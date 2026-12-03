import { Test, TestingModule } from "@nestjs/testing";
import type { Response } from "express";
import { AuthenticatedRequest, ResumesController } from "./resumes.controller";
import { ResumesService } from "./resumes.service";

describe("ResumesController", () => {
  let controller: ResumesController;

  const mockResumesService = {
    createWithUpload: jest.fn(),
    findAll: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    createVersion: jest.fn(),
    getVersions: jest.fn(),
    getVersion: jest.fn(),
    getFilePathForUser: jest.fn(),
  };

  const mockUserReq = {
    user: { id: "user-1", email: "test@example.com" },
  } as unknown as AuthenticatedRequest;

  beforeEach(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [ResumesController],
      providers: [
        {
          provide: ResumesService,
          useValue: mockResumesService,
        },
      ],
    }).compile();

    controller = moduleRef.get<ResumesController>(ResumesController);
    jest.clearAllMocks();
  });

  it("should upload resume and call createWithUpload", async () => {
    const mockFile = { originalname: "resume.pdf" } as Express.Multer.File;
    mockResumesService.createWithUpload.mockResolvedValue({ id: "res-1" });

    const result = await controller.uploadResume(mockUserReq, mockFile, {
      title: "My Resume",
    });

    expect(mockResumesService.createWithUpload).toHaveBeenCalledWith(
      "user-1",
      mockFile,
      { title: "My Resume" },
    );
    expect(result.id).toBe("res-1");
  });

  it("should get all resumes for current user", async () => {
    mockResumesService.findAll.mockResolvedValue([{ id: "res-1" }]);

    const result = await controller.getResumes(mockUserReq);

    expect(mockResumesService.findAll).toHaveBeenCalledWith(
      "user-1",
      undefined,
    );
    expect(result).toHaveLength(1);
  });

  it("should get single resume by id", async () => {
    mockResumesService.findOne.mockResolvedValue({ id: "res-1" });

    const result = await controller.getResume(mockUserReq, "res-1");

    expect(mockResumesService.findOne).toHaveBeenCalledWith("user-1", "res-1");
    expect(result.id).toBe("res-1");
  });

  it("should create new version for resume", async () => {
    mockResumesService.createVersion.mockResolvedValue({ versionNumber: 2 });

    const result = await controller.createVersion(
      mockUserReq,
      "res-1",
      { changeSummary: "Version 2 changes" },
      undefined,
    );

    expect(mockResumesService.createVersion).toHaveBeenCalledWith(
      "user-1",
      "res-1",
      { changeSummary: "Version 2 changes" },
      undefined,
    );
    expect(result.versionNumber).toBe(2);
  });

  it("should delete resume", async () => {
    mockResumesService.delete.mockResolvedValue({ success: true });

    const result = await controller.deleteResume(mockUserReq, "res-1");

    expect(mockResumesService.delete).toHaveBeenCalledWith("user-1", "res-1");
    expect(result.success).toBe(true);
  });

  it("should serve downloaded resume with safe attachment and nosniff headers", async () => {
    mockResumesService.getFilePathForUser.mockResolvedValue(
      "/tmp/uploads/resumes/user-1/abc-123.pdf",
    );
    const mockRes = {
      setHeader: jest.fn(),
      sendFile: jest.fn(),
    } as unknown as Response;

    await controller.downloadFile(
      mockUserReq,
      "user-1",
      "abc-123.pdf",
      mockRes,
    );

    expect(mockResumesService.getFilePathForUser).toHaveBeenCalledWith(
      "user-1",
      "user-1/abc-123.pdf",
    );
    expect(mockRes.setHeader).toHaveBeenCalledWith(
      "X-Content-Type-Options",
      "nosniff",
    );
    expect(mockRes.setHeader).toHaveBeenCalledWith(
      "Content-Type",
      "application/pdf",
    );
    expect(mockRes.setHeader).toHaveBeenCalledWith(
      "Content-Disposition",
      'attachment; filename="abc-123.pdf"',
    );
    expect(mockRes.sendFile).toHaveBeenCalledWith(
      "/tmp/uploads/resumes/user-1/abc-123.pdf",
      expect.any(Function),
    );
  });

  it("should pass encoded traversal segments to service for rejection", async () => {
    mockResumesService.getFilePathForUser.mockRejectedValue(
      new Error("Forbidden"),
    );
    const mockRes = {
      setHeader: jest.fn(),
      sendFile: jest.fn(),
    } as unknown as Response;

    await expect(
      controller.downloadFile(
        mockUserReq,
        "user-1",
        "..%2fuser-2%2fevil.pdf",
        mockRes,
      ),
    ).rejects.toThrow("Forbidden");
  });
});
