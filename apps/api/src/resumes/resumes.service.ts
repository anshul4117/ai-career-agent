import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma, ResumeFileType, ResumeStatus } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ResumeStorageService } from "./storage/resume-storage.service";
import {
  CreateResumeDto,
  CreateResumeVersionDto,
  UpdateResumeDto,
} from "./dto/create-resume.dto";

const ALLOWED_MIME_TYPES: Record<string, ResumeFileType> = {
  "application/pdf": ResumeFileType.PDF,
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    ResumeFileType.DOCX,
  "application/msword": ResumeFileType.DOCX,
};

const ALLOWED_EXTENSIONS: Record<string, string[]> = {
  "application/pdf": [".pdf"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [
    ".docx",
  ],
  "application/msword": [".doc"],
};

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB

@Injectable()
export class ResumesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storageService: ResumeStorageService,
  ) {}

  /**
   * Validate MIME type, extension, size, and actual binary magic bytes.
   */
  private validateUploadedFile(file: Express.Multer.File): ResumeFileType {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException("Resume file is required.");
    }

    const effectiveSize = Math.max(file.size || 0, file.buffer.length);
    if (effectiveSize > MAX_FILE_SIZE) {
      throw new BadRequestException("File size exceeds 5MB limit.");
    }

    const fileType = ALLOWED_MIME_TYPES[file.mimetype];
    if (!fileType) {
      throw new BadRequestException(
        "Invalid file type. Only PDF, DOC, and DOCX documents are accepted (max 5MB).",
      );
    }

    const extMatch = (file.originalname || "").toLowerCase().match(/\.[^.]+$/);
    const ext = extMatch ? extMatch[0] : "";
    const allowedExts = ALLOWED_EXTENSIONS[file.mimetype] || [];
    if (!allowedExts.includes(ext)) {
      throw new BadRequestException(
        "File extension does not match the declared document format.",
      );
    }

    if (!this.hasValidFileSignature(file.buffer, file.mimetype)) {
      throw new BadRequestException(
        "File content signature does not match a valid PDF, DOC, or DOCX document.",
      );
    }

    return fileType;
  }

  private hasValidFileSignature(buffer: Buffer, mimetype: string): boolean {
    if (mimetype === "application/pdf") {
      // PDF files start with %PDF- (allow up to 16 bytes of leading whitespace)
      const head = buffer.subarray(0, 16).toString("ascii").trimStart();
      return head.startsWith("%PDF-");
    }

    if (
      mimetype ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    ) {
      // DOCX is an OOXML ZIP container: PK\x03\x04 (or empty/spanned ZIP)
      if (buffer.length < 4) return false;
      const isZip =
        buffer[0] === 0x50 &&
        buffer[1] === 0x4b &&
        ((buffer[2] === 0x03 && buffer[3] === 0x04) ||
          (buffer[2] === 0x05 && buffer[3] === 0x06) ||
          (buffer[2] === 0x07 && buffer[3] === 0x08));
      return isZip;
    }

    if (mimetype === "application/msword") {
      // Legacy .doc uses OLE2 Compound File Binary Format: D0 CF 11 E0 A1 B1 1A E1
      if (buffer.length < 8) return false;
      const ole2 = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
      return ole2.every((byte, idx) => buffer[idx] === byte);
    }

    return false;
  }

  /**
   * Upload resume and atomically initialize both Resume and Version 1.
   */
  async createWithUpload(
    userId: string,
    file: Express.Multer.File,
    dto: CreateResumeDto = {},
  ) {
    const fileType = this.validateUploadedFile(file);
    const stored = await this.storageService.saveFile(userId, file);

    const title =
      dto.title?.trim() ||
      file.originalname.replace(/\.[^/.]+$/, "").trim() ||
      "Untitled Resume";

    try {
      return await this.prisma.$transaction(async (tx) => {
        // If setting as default, clear previous defaults for this user
        if (dto.isDefault) {
          await tx.resume.updateMany({
            where: { userId, isDefault: true },
            data: { isDefault: false },
          });
        }

        // 1. Create parent Resume record (currentVersion = 1)
        const resume = await tx.resume.create({
          data: {
            userId,
            title,
            fileUrl: stored.fileUrl,
            fileType,
            fileSize: stored.fileSize,
            originalFileName: stored.originalFileName,
            isDefault: dto.isDefault ?? false,
            status: ResumeStatus.ACTIVE,
            currentVersion: 1,
            templateId: dto.templateId ?? "default",
            themeConfig:
              (dto.themeConfig as Prisma.InputJsonValue) ?? Prisma.JsonNull,
            customSections:
              (dto.customSections as Prisma.InputJsonValue) ?? Prisma.JsonNull,
          },
        });

        // 2. Atomically create initial ResumeVersion (versionNumber = 1)
        const version = await tx.resumeVersion.create({
          data: {
            resumeId: resume.id,
            versionNumber: 1,
            title: `${title} (v1)`,
            fileUrl: stored.fileUrl,
            contentSnapshot: {},
            themeSnapshot:
              (dto.themeConfig as Prisma.InputJsonValue) ?? Prisma.JsonNull,
            changeSummary: "Initial version",
          },
        });

        return {
          ...resume,
          versions: [version],
        };
      });
    } catch (err) {
      await this.storageService.deleteFile(stored.fileUrl).catch(() => false);
      throw err;
    }
  }

  /**
   * Create resume from builder without initial file.
   */
  async create(userId: string, dto: CreateResumeDto = {}) {
    const title = dto.title?.trim() || "Untitled Resume";

    return this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) {
        await tx.resume.updateMany({
          where: { userId, isDefault: true },
          data: { isDefault: false },
        });
      }

      const resume = await tx.resume.create({
        data: {
          userId,
          title,
          fileUrl: "",
          fileType: ResumeFileType.PDF,
          fileSize: 0,
          originalFileName: `${title}.pdf`,
          isDefault: dto.isDefault ?? false,
          status: ResumeStatus.ACTIVE,
          currentVersion: 1,
          templateId: dto.templateId ?? "default",
          themeConfig:
            (dto.themeConfig as Prisma.InputJsonValue) ?? Prisma.JsonNull,
          customSections:
            (dto.customSections as Prisma.InputJsonValue) ?? Prisma.JsonNull,
        },
      });

      const version = await tx.resumeVersion.create({
        data: {
          resumeId: resume.id,
          versionNumber: 1,
          title: `${title} (v1)`,
          fileUrl: "",
          contentSnapshot: (dto.customSections as Prisma.InputJsonValue) ?? {},
          themeSnapshot:
            (dto.themeConfig as Prisma.InputJsonValue) ?? Prisma.JsonNull,
          changeSummary: "Initial version",
        },
      });

      return {
        ...resume,
        versions: [version],
      };
    });
  }

  /**
   * List all resumes belonging to user.
   */
  async findAll(userId: string, status?: ResumeStatus) {
    return this.prisma.resume.findMany({
      where: {
        userId,
        ...(status ? { status } : {}),
      },
      include: {
        versions: {
          orderBy: { versionNumber: "desc" },
          take: 5,
        },
        parseResults: {
          orderBy: { createdAt: "desc" },
          take: 1,
        },
        analyses: {
          orderBy: { createdAt: "desc" },
          take: 1,
        },
      },
      orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }],
    });
  }

  /**
   * Find single resume with ownership verification.
   */
  async findOne(userId: string, id: string) {
    const resume = await this.prisma.resume.findUnique({
      where: { id },
      include: {
        versions: {
          orderBy: { versionNumber: "desc" },
        },
        parseResults: {
          orderBy: { createdAt: "desc" },
          take: 5,
        },
        analyses: {
          orderBy: { createdAt: "desc" },
          take: 5,
        },
      },
    });

    if (!resume) {
      throw new NotFoundException("Resume not found");
    }

    if (resume.userId !== userId) {
      throw new ForbiddenException("Access denied to this resume");
    }

    return resume;
  }

  /**
   * Update resume metadata and preferences.
   */
  async update(userId: string, id: string, dto: UpdateResumeDto) {
    await this.findOne(userId, id); // validates ownership

    return this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) {
        await tx.resume.updateMany({
          where: { userId, isDefault: true, id: { not: id } },
          data: { isDefault: false },
        });
      }

      return tx.resume.update({
        where: { id },
        data: {
          ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
          ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
          ...(dto.templateId !== undefined
            ? { templateId: dto.templateId }
            : {}),
          ...(dto.themeConfig !== undefined
            ? { themeConfig: dto.themeConfig as Prisma.InputJsonValue }
            : {}),
          ...(dto.customSections !== undefined
            ? { customSections: dto.customSections as Prisma.InputJsonValue }
            : {}),
        },
      });
    });
  }

  /**
   * Create a new immutable version for an existing resume.
   */
  async createVersion(
    userId: string,
    resumeId: string,
    dto: CreateResumeVersionDto,
    file?: Express.Multer.File,
  ) {
    const resume = await this.findOne(userId, resumeId);

    let fileUrl = resume.fileUrl;
    let newlyStoredUrl: string | null = null;
    if (file && file.buffer) {
      this.validateUploadedFile(file);
      const stored = await this.storageService.saveFile(userId, file);
      fileUrl = stored.fileUrl;
      newlyStoredUrl = stored.fileUrl;
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const nextVersionNumber = resume.currentVersion + 1;
        const title =
          dto.title?.trim() || `${resume.title} (v${nextVersionNumber})`;

        const version = await tx.resumeVersion.create({
          data: {
            resumeId,
            versionNumber: nextVersionNumber,
            title,
            fileUrl,
            contentSnapshot:
              (dto.contentSnapshot as Prisma.InputJsonValue) ?? {},
            themeSnapshot:
              (dto.themeSnapshot as Prisma.InputJsonValue) ?? Prisma.JsonNull,
            changeSummary: dto.changeSummary ?? null,
          },
        });

        await tx.resume.update({
          where: { id: resumeId },
          data: {
            currentVersion: nextVersionNumber,
            fileUrl,
            updatedAt: new Date(),
          },
        });

        return version;
      });
    } catch (err) {
      if (newlyStoredUrl) {
        await this.storageService.deleteFile(newlyStoredUrl).catch(() => false);
      }
      throw err;
    }
  }

  /**
   * List all versions of a specific resume.
   */
  async getVersions(userId: string, resumeId: string) {
    await this.findOne(userId, resumeId); // validates ownership

    return this.prisma.resumeVersion.findMany({
      where: { resumeId },
      orderBy: { versionNumber: "desc" },
    });
  }

  /**
   * Get specific version with ownership validation.
   */
  async getVersion(userId: string, resumeId: string, versionId: string) {
    await this.findOne(userId, resumeId);

    const version = await this.prisma.resumeVersion.findUnique({
      where: { id: versionId },
    });

    if (!version || version.resumeId !== resumeId) {
      throw new NotFoundException("Resume version not found");
    }

    return version;
  }

  /**
   * Delete resume and clean up all version storage assets post-commit.
   */
  async delete(userId: string, id: string) {
    const resume = await this.findOne(userId, id);

    const assetsToDelete = new Set<string>();
    if (resume.fileUrl) {
      assetsToDelete.add(resume.fileUrl);
    }
    if (Array.isArray(resume.versions)) {
      for (const version of resume.versions) {
        if (version.fileUrl) {
          assetsToDelete.add(version.fileUrl);
        }
      }
    }

    await this.prisma.resume.delete({
      where: { id },
    });

    // Cleanup physical/Cloudinary files after DB commit
    if (assetsToDelete.size > 0) {
      await Promise.allSettled(
        Array.from(assetsToDelete).map((assetUrl) => {
          const storageKey = assetUrl.replace(
            /^\/api\/v1\/resumes\/files\//,
            "",
          );
          return this.storageService.deleteFile(storageKey);
        }),
      );
    }

    return { success: true, message: "Resume deleted successfully" };
  }

  /**
   * Return absolute file path for serving/downloading with strict path and DB ownership checks.
   */
  async getFilePathForUser(userId: string, storageKey: string) {
    if (
      !storageKey ||
      storageKey.includes("\0") ||
      storageKey.includes("\\") ||
      storageKey.includes("..")
    ) {
      throw new ForbiddenException("Access denied to requested file");
    }

    const segments = storageKey.split("/").filter(Boolean);
    if (segments.length !== 2) {
      throw new ForbiddenException("Access denied to requested file");
    }

    const [targetUserId, fileName] = segments;
    if (
      targetUserId !== userId ||
      fileName === "." ||
      fileName === ".." ||
      !/^[a-zA-Z0-9._-]+$/.test(fileName)
    ) {
      throw new ForbiddenException("Access denied to requested file");
    }

    const normalizedKey = `${userId}/${fileName}`;
    const expectedFileUrl = `/api/v1/resumes/files/${normalizedKey}`;

    // Verify the file is actually owned by this user in the database
    const ownedResume = await this.prisma.resume.findFirst({
      where: {
        userId,
        OR: [
          { fileUrl: expectedFileUrl },
          { versions: { some: { fileUrl: expectedFileUrl } } },
        ],
      },
      select: { id: true, originalFileName: true },
    });

    if (!ownedResume) {
      throw new ForbiddenException("Access denied to requested file");
    }

    const filePath = this.storageService.getFilePath(normalizedKey);
    if (!filePath) {
      throw new NotFoundException("File not found on storage");
    }

    return filePath;
  }
}
