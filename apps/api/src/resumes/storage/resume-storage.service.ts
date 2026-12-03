import { Injectable, Logger } from "@nestjs/common";
import * as fs from "fs";
import * as path from "path";
import * as crypto from "crypto";
import { v2 as cloudinary, UploadApiResponse } from "cloudinary";

export interface StoredFileResult {
  fileUrl: string;
  storageKey: string;
  originalFileName: string;
  fileSize: number;
}

const MIME_TO_EXT: Record<string, string> = {
  "application/pdf": ".pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    ".docx",
  "application/msword": ".doc",
};

@Injectable()
export class ResumeStorageService {
  private readonly logger = new Logger(ResumeStorageService.name);
  private readonly uploadBaseDir: string;
  private readonly isCloudinaryConfigured: boolean;

  constructor() {
    this.uploadBaseDir = path.resolve(process.cwd(), "uploads", "resumes");
    this.ensureUploadDir();

    const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
    const apiKey = process.env.CLOUDINARY_API_KEY;
    const apiSecret = process.env.CLOUDINARY_API_SECRET;

    if (cloudName && apiKey && apiSecret) {
      cloudinary.config({
        cloud_name: cloudName,
        api_key: apiKey,
        api_secret: apiSecret,
        secure: true,
      });
      this.isCloudinaryConfigured = true;
      this.logger.log("Cloudinary storage provider initialized successfully");
    } else if (process.env.CLOUDINARY_URL) {
      cloudinary.config({
        secure: true,
      });
      this.isCloudinaryConfigured = true;
      this.logger.log(
        "Cloudinary storage provider initialized via CLOUDINARY_URL",
      );
    } else {
      this.isCloudinaryConfigured = false;
      this.logger.warn(
        "Cloudinary environment variables not set. Using local disk storage fallback. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET in .env for production Cloudinary uploads.",
      );
    }
  }

  private ensureUploadDir(): void {
    try {
      if (!fs.existsSync(this.uploadBaseDir)) {
        fs.mkdirSync(this.uploadBaseDir, { recursive: true });
      }
    } catch (err) {
      this.logger.error("Failed to initialize resumes upload directory", err);
    }
  }

  /**
   * Store uploaded buffer to Cloudinary (or local fallback).
   */
  async saveFile(
    userId: string,
    file: Express.Multer.File,
  ): Promise<StoredFileResult> {
    if (this.isCloudinaryConfigured) {
      return this.uploadToCloudinary(userId, file);
    }
    return this.saveToLocal(userId, file);
  }

  private async uploadToCloudinary(
    userId: string,
    file: Express.Multer.File,
  ): Promise<StoredFileResult> {
    return new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        {
          resource_type: "auto",
          folder: `ai-career-agent/resumes/${userId}`,
          use_filename: true,
          unique_filename: true,
        },
        (error, result: UploadApiResponse | undefined) => {
          if (error || !result) {
            this.logger.error(
              "Cloudinary upload failed, falling back to local disk",
              error,
            );
            return this.saveToLocal(userId, file).then(resolve).catch(reject);
          }

          resolve({
            fileUrl: result.secure_url,
            storageKey: result.public_id,
            originalFileName: file.originalname,
            fileSize: result.bytes || file.size,
          });
        },
      );

      uploadStream.end(file.buffer);
    });
  }

  private async saveToLocal(
    userId: string,
    file: Express.Multer.File,
  ): Promise<StoredFileResult> {
    const userDir = path.join(this.uploadBaseDir, userId);
    if (!fs.existsSync(userDir)) {
      fs.mkdirSync(userDir, { recursive: true });
    }

    const safeExt = MIME_TO_EXT[file.mimetype] || ".pdf";
    const uniqueKey = `${crypto.randomUUID()}${safeExt}`;
    const destinationPath = path.join(userDir, uniqueKey);

    await fs.promises.writeFile(destinationPath, file.buffer);

    const storageKey = `${userId}/${uniqueKey}`;
    const fileUrl = `/api/v1/resumes/files/${storageKey}`;

    return {
      fileUrl,
      storageKey,
      originalFileName: file.originalname,
      fileSize: file.size,
    };
  }

  /**
   * Retrieve file path and check existence (for local files) without allowing path traversal.
   */
  getFilePath(storageKey: string): string | null {
    if (!storageKey || storageKey.includes("\0") || storageKey.includes("\\")) {
      return null;
    }

    const baseDir = path.resolve(this.uploadBaseDir);
    const segments = storageKey.split("/").filter(Boolean);
    if (
      segments.length !== 2 ||
      segments.some((seg) => seg === "." || seg === "..")
    ) {
      return null;
    }

    const resolvedPath = path.resolve(baseDir, segments[0], segments[1]);
    if (!resolvedPath.startsWith(baseDir + path.sep)) {
      return null;
    }

    if (!fs.existsSync(resolvedPath)) {
      return null;
    }

    return resolvedPath;
  }

  /**
   * Verify whether a storage key or URL belongs to the specified user.
   */
  belongsToUser(storageKeyOrUrl: string, userId: string): boolean {
    if (
      !storageKeyOrUrl ||
      !userId ||
      storageKeyOrUrl.includes("\0") ||
      storageKeyOrUrl.includes("\\") ||
      storageKeyOrUrl.includes("..")
    ) {
      return false;
    }

    if (storageKeyOrUrl.startsWith("/api/v1/resumes/files/")) {
      const localKey = storageKeyOrUrl.slice("/api/v1/resumes/files/".length);
      const segments = localKey.split("/").filter(Boolean);
      return segments.length === 2 && segments[0] === userId;
    }

    const cloudinaryTarget = this.extractCloudinaryTarget(storageKeyOrUrl);
    if (cloudinaryTarget) {
      return cloudinaryTarget.publicId.startsWith(
        `ai-career-agent/resumes/${userId}/`,
      );
    }

    const segments = storageKeyOrUrl.split("/").filter(Boolean);
    return segments.length === 2 && segments[0] === userId;
  }

  private extractCloudinaryTarget(storageKeyOrUrl: string): {
    publicId: string;
    resourceType: "image" | "raw" | "video";
    fromUrl: boolean;
  } | null {
    const urlMatch = storageKeyOrUrl.match(
      /^https?:\/\/res\.cloudinary\.com\/[^/]+\/(image|raw|video)\/upload\/(?:v\d+\/)?(.+)$/i,
    );
    if (urlMatch) {
      const resourceType = urlMatch[1].toLowerCase() as
        "image" | "raw" | "video";
      const rawPath = decodeURIComponent(urlMatch[2].split("?")[0]);
      const publicId =
        resourceType === "raw" ? rawPath : rawPath.replace(/\.[^/.]+$/, "");
      return { publicId, resourceType, fromUrl: true };
    }

    if (storageKeyOrUrl.startsWith("ai-career-agent/resumes/")) {
      const isRawExt = /\.(docx?|doc)$/i.test(storageKeyOrUrl);
      return {
        publicId: isRawExt
          ? storageKeyOrUrl
          : storageKeyOrUrl.replace(/\.[^/.]+$/, ""),
        resourceType: isRawExt ? "raw" : "image",
        fromUrl: false,
      };
    }

    return null;
  }

  /**
   * Delete a stored file from Cloudinary or local storage.
   */
  async deleteFile(storageKeyOrUrl: string): Promise<boolean> {
    if (
      !storageKeyOrUrl ||
      storageKeyOrUrl.includes("\0") ||
      storageKeyOrUrl.includes("\\") ||
      storageKeyOrUrl.includes("..")
    ) {
      return false;
    }

    const cloudinaryTarget = this.extractCloudinaryTarget(storageKeyOrUrl);
    if (cloudinaryTarget && this.isCloudinaryConfigured) {
      try {
        const res = (await cloudinary.uploader.destroy(
          cloudinaryTarget.publicId,
          { resource_type: cloudinaryTarget.resourceType },
        )) as { result?: string } | undefined;

        if (
          !cloudinaryTarget.fromUrl &&
          res?.result !== "ok" &&
          res?.result !== "not found"
        ) {
          const fallbackType =
            cloudinaryTarget.resourceType === "raw" ? "image" : "raw";
          await cloudinary.uploader.destroy(cloudinaryTarget.publicId, {
            resource_type: fallbackType,
          });
        }
        return true;
      } catch {
        this.logger.warn("Failed to delete Cloudinary resume asset");
        return false;
      }
    }

    const normalizedLocalKey = storageKeyOrUrl.replace(
      /^\/api\/v1\/resumes\/files\//,
      "",
    );
    const filePath = this.getFilePath(normalizedLocalKey);
    if (filePath && fs.existsSync(filePath)) {
      try {
        await fs.promises.unlink(filePath);
        return true;
      } catch {
        this.logger.warn("Failed to delete local resume asset");
        return false;
      }
    }

    return true;
  }
}
