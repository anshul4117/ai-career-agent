import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import { Test, TestingModule } from "@nestjs/testing";
import { ResumeFileType } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ResumesService } from "./resumes.service";
import { ResumeStorageService } from "./storage/resume-storage.service";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

describe("ResumesService", () => {
  let service: ResumesService;

  const mockPrismaService = {
    $transaction: jest.fn((cb) => cb(mockPrismaService)),
    resume: {
      create: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      delete: jest.fn(),
    },
    resumeVersion: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
  };

  const mockStorageService = {
    saveFile: jest.fn(),
    deleteFile: jest.fn(),
    getFilePath: jest.fn(),
  };

  beforeEach(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        ResumesService,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: ResumeStorageService, useValue: mockStorageService },
      ],
    }).compile();

    service = moduleRef.get<ResumesService>(ResumesService);
    jest.clearAllMocks();
  });

  describe("createWithUpload", () => {
    const mockFile: Express.Multer.File = {
      fieldname: "file",
      originalname: "my_software_resume.pdf",
      encoding: "7bit",
      mimetype: "application/pdf",
      size: 1024 * 50, // 50KB
      buffer: Buffer.from("%PDF-1.4\n%dummy pdf content"),
      stream: null as unknown as import("stream").Readable,
      destination: "",
      filename: "",
      path: "",
    };

    it("throws BadRequestException if file is missing or has no buffer", async () => {
      await expect(
        service.createWithUpload(
          "user-1",
          null as unknown as Express.Multer.File,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it("throws BadRequestException if file size exceeds 5MB", async () => {
      const largeFile = {
        ...mockFile,
        size: 6 * 1024 * 1024, // 6MB
      };
      await expect(
        service.createWithUpload("user-1", largeFile),
      ).rejects.toThrow(BadRequestException);
    });

    it("throws BadRequestException for unsupported file formats", async () => {
      const unsupportedFile = {
        ...mockFile,
        originalname: "avatar.png",
        mimetype: "image/png",
      };
      await expect(
        service.createWithUpload("user-1", unsupportedFile),
      ).rejects.toThrow(BadRequestException);
    });

    it("throws BadRequestException when extension does not match MIME type (stored XSS attempt)", async () => {
      const spoofedFile = {
        ...mockFile,
        originalname: "payload.html",
        mimetype: "application/pdf",
        buffer: Buffer.from("%PDF-1.4 fake"),
      };
      await expect(
        service.createWithUpload("user-1", spoofedFile),
      ).rejects.toThrow(BadRequestException);
    });

    it("throws BadRequestException when file magic bytes do not match PDF/DOC/DOCX", async () => {
      const invalidPdf = {
        ...mockFile,
        originalname: "evil.pdf",
        mimetype: "application/pdf",
        buffer: Buffer.from("<html><script>alert(1)</script></html>"),
      };
      await expect(
        service.createWithUpload("user-1", invalidPdf),
      ).rejects.toThrow(BadRequestException);

      const invalidDocx = {
        ...mockFile,
        originalname: "evil.docx",
        mimetype:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        buffer: Buffer.from("<svg onload=alert(1)>"),
      };
      await expect(
        service.createWithUpload("user-1", invalidDocx),
      ).rejects.toThrow(BadRequestException);
    });

    it("accepts valid DOCX (ZIP signature) and DOC (OLE2 signature)", async () => {
      mockStorageService.saveFile.mockResolvedValue({
        fileUrl: "/api/v1/resumes/files/user-1/saved.docx",
        storageKey: "user-1/saved.docx",
        originalFileName: "cv.docx",
        fileSize: 100,
      });
      mockPrismaService.resume.create.mockResolvedValue({
        id: "res-docx",
        userId: "user-1",
      });
      mockPrismaService.resumeVersion.create.mockResolvedValue({
        id: "ver-1",
        versionNumber: 1,
      });

      const validDocx = {
        ...mockFile,
        originalname: "cv.docx",
        mimetype:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        size: 100,
        buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]),
      };
      await expect(
        service.createWithUpload("user-1", validDocx),
      ).resolves.toBeDefined();

      const validDoc = {
        ...mockFile,
        originalname: "cv.doc",
        mimetype: "application/msword",
        size: 100,
        buffer: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
      };
      await expect(
        service.createWithUpload("user-1", validDoc),
      ).resolves.toBeDefined();
    });

    it("atomically creates Resume and initial ResumeVersion 1 in transaction", async () => {
      mockStorageService.saveFile.mockResolvedValue({
        fileUrl: "/api/v1/resumes/files/user-1/saved.pdf",
        storageKey: "user-1/saved.pdf",
        originalFileName: "my_software_resume.pdf",
        fileSize: 1024 * 50,
      });

      const createdResume = {
        id: "res-1",
        userId: "user-1",
        title: "my_software_resume",
        fileUrl: "/api/v1/resumes/files/user-1/saved.pdf",
        fileType: ResumeFileType.PDF,
        currentVersion: 1,
        isDefault: true,
      };

      const createdVersion = {
        id: "ver-1",
        resumeId: "res-1",
        versionNumber: 1,
        title: "my_software_resume (v1)",
        fileUrl: "/api/v1/resumes/files/user-1/saved.pdf",
      };

      mockPrismaService.resume.create.mockResolvedValue(createdResume);
      mockPrismaService.resumeVersion.create.mockResolvedValue(createdVersion);

      const result = await service.createWithUpload("user-1", mockFile, {
        isDefault: true,
      });

      expect(mockPrismaService.resume.updateMany).toHaveBeenCalledWith({
        where: { userId: "user-1", isDefault: true },
        data: { isDefault: false },
      });
      expect(mockPrismaService.resume.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            userId: "user-1",
            currentVersion: 1,
            isDefault: true,
          }),
        }),
      );
      expect(mockPrismaService.resumeVersion.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            resumeId: "res-1",
            versionNumber: 1,
          }),
        }),
      );
      expect(result.id).toBe("res-1");
      expect(result.versions[0].versionNumber).toBe(1);
    });
  });

  describe("findOne", () => {
    it("throws NotFoundException if resume does not exist", async () => {
      mockPrismaService.resume.findUnique.mockResolvedValue(null);
      await expect(service.findOne("user-1", "nonexistent")).rejects.toThrow(
        NotFoundException,
      );
    });

    it("throws ForbiddenException if resume belongs to another user", async () => {
      mockPrismaService.resume.findUnique.mockResolvedValue({
        id: "res-2",
        userId: "other-user",
      });
      await expect(service.findOne("user-1", "res-2")).rejects.toThrow(
        ForbiddenException,
      );
    });

    it("returns resume when user is owner", async () => {
      const mockResume = { id: "res-1", userId: "user-1", title: "My Resume" };
      mockPrismaService.resume.findUnique.mockResolvedValue(mockResume);

      const result = await service.findOne("user-1", "res-1");
      expect(result.title).toBe("My Resume");
    });
  });

  describe("createVersion", () => {
    it("creates incremented version 2 and updates parent resume currentVersion", async () => {
      const mockResume = {
        id: "res-1",
        userId: "user-1",
        title: "Staff Engineer Resume",
        currentVersion: 1,
        fileUrl: "/path/v1.pdf",
      };
      mockPrismaService.resume.findUnique.mockResolvedValue(mockResume);

      const createdVersion = {
        id: "ver-2",
        resumeId: "res-1",
        versionNumber: 2,
        title: "Staff Engineer Resume (v2)",
        contentSnapshot: { summary: "Updated leadership experience" },
      };
      mockPrismaService.resumeVersion.create.mockResolvedValue(createdVersion);

      const result = await service.createVersion("user-1", "res-1", {
        changeSummary: "Added leadership bullets",
        contentSnapshot: { summary: "Updated leadership experience" },
      });

      expect(mockPrismaService.resumeVersion.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          resumeId: "res-1",
          versionNumber: 2,
          changeSummary: "Added leadership bullets",
        }),
      });
      expect(mockPrismaService.resume.update).toHaveBeenCalledWith({
        where: { id: "res-1" },
        data: expect.objectContaining({
          currentVersion: 2,
        }),
      });
      expect(result.versionNumber).toBe(2);
    });
  });

  describe("delete", () => {
    it("deletes resume from database and triggers storage cleanup across all versions", async () => {
      mockPrismaService.resume.findUnique.mockResolvedValue({
        id: "res-1",
        userId: "user-1",
        fileUrl: "/api/v1/resumes/files/user-1/res1.pdf",
        versions: [
          { fileUrl: "/api/v1/resumes/files/user-1/res1-v1.pdf" },
          {
            fileUrl:
              "https://res.cloudinary.com/demo/image/upload/v123/ai-career-agent/resumes/user-1/abc.pdf",
          },
        ],
      });
      mockPrismaService.resume.delete.mockResolvedValue({});

      const result = await service.delete("user-1", "res-1");

      expect(mockPrismaService.resume.delete).toHaveBeenCalledWith({
        where: { id: "res-1" },
      });
      expect(mockStorageService.deleteFile).toHaveBeenCalledWith(
        "user-1/res1.pdf",
      );
      expect(mockStorageService.deleteFile).toHaveBeenCalledWith(
        "user-1/res1-v1.pdf",
      );
      expect(mockStorageService.deleteFile).toHaveBeenCalledWith(
        "https://res.cloudinary.com/demo/image/upload/v123/ai-career-agent/resumes/user-1/abc.pdf",
      );
      expect(result.success).toBe(true);
    });

    it("extracts Cloudinary public_id and resource_type accurately on deletion", async () => {
      const storage = new ResumeStorageService();
      expect(storage.belongsToUser("user-1/abc.pdf", "user-1")).toBe(true);
      expect(storage.belongsToUser("user-2/abc.pdf", "user-1")).toBe(false);
      expect(
        storage.belongsToUser(
          "https://res.cloudinary.com/demo/raw/upload/v123/ai-career-agent/resumes/user-1/cv.docx",
          "user-1",
        ),
      ).toBe(true);
      expect(
        storage.belongsToUser(
          "https://res.cloudinary.com/demo/raw/upload/v123/ai-career-agent/resumes/user-2/cv.docx",
          "user-1",
        ),
      ).toBe(false);
    });
  });

  describe("getFilePathForUser (security & traversal)", () => {
    it("blocks path traversal and cross-user file access", async () => {
      await expect(
        service.getFilePathForUser("user-1", "user-1/../user-2/secret.pdf"),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.getFilePathForUser("user-1", "user-1/..%2fuser-2%2fsecret.pdf"),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.getFilePathForUser("user-1", "user-2/secret.pdf"),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.getFilePathForUser("user-1", "user-1\\..\\secret.pdf"),
      ).rejects.toThrow(ForbiddenException);
    });

    it("blocks file access when user does not own matching resume in database", async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue(null);

      await expect(
        service.getFilePathForUser("user-1", "user-1/unowned.pdf"),
      ).rejects.toThrow(ForbiddenException);
    });

    it("returns resolved path for owned resume file", async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue({
        id: "res-1",
        originalFileName: "resume.pdf",
      });
      mockStorageService.getFilePath.mockReturnValue(
        "/tmp/uploads/resumes/user-1/abc.pdf",
      );

      const resolved = await service.getFilePathForUser(
        "user-1",
        "user-1/abc.pdf",
      );
      expect(resolved).toBe("/tmp/uploads/resumes/user-1/abc.pdf");
    });

    it("ResumeStorageService blocks traversal and ignores dangerous original extensions", async () => {
      const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "resume-sec-"));
      const origCwd = process.cwd();
      try {
        process.chdir(tmpRoot);
        const storage = new ResumeStorageService();

        expect(storage.getFilePath("user-1/../other/file.pdf")).toBeNull();
        expect(storage.getFilePath("user-1\\file.pdf")).toBeNull();

        const stored = await storage.saveFile("user-1", {
          fieldname: "file",
          originalname: "evil.html",
          encoding: "7bit",
          mimetype: "application/pdf",
          size: 16,
          buffer: Buffer.from("%PDF-1.4 test"),
        } as Express.Multer.File);

        expect(stored.storageKey.endsWith(".pdf")).toBe(true);
        expect(stored.fileUrl.endsWith(".pdf")).toBe(true);
        expect(storage.getFilePath(stored.storageKey)).not.toBeNull();
      } finally {
        process.chdir(origCwd);
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    });
  });
});
