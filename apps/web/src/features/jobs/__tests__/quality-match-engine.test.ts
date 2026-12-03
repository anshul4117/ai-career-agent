import { qualityEngineService } from "../services/quality-engine.service";
import { matchEngineService } from "../services/match-engine.service";
import { mapBackendJobToFrontendJob } from "../services/job.service";
import type { Job } from "../types/jobs.types";
import type { Skill } from "@/features/profile/types/skill.types";
import type { Education } from "@/features/profile/types/education.types";
import type { CareerPreference } from "@/features/profile/types/career-preference.types";

describe("qualityEngineService & matchEngineService", () => {
  it("maps Greenhouse COMPANY jobs accurately instead of marking them manual", () => {
    const mapped = mapBackendJobToFrontendJob({
      id: "job-1",
      title: "Payments Risk Analyst II",
      company: {
        id: "co-1",
        name: "Coinbase",
        logoUrl: null,
        websiteUrl: "https://coinbase.com",
        industry: "Fintech",
      },
      location: "Hyderabad, India",
      workMode: "HYBRID",
      employmentType: "FULL_TIME",
      experienceMinYears: 1,
      salaryMin: 860050,
      salaryMax: 860050,
      currency: "INR",
      skillsRequired: ["SQL", "Risk Operations"],
      description:
        "Conduct detailed reviews of escalated customer accounts to identify and mitigate payments fraud risks, including chargebacks, ACH returns, and wire disputes across global markets.",
      postedAt: new Date().toISOString(),
      jobSources: [
        {
          source: "COMPANY",
          sourceJobId: "greenhouse-coinbase-8334164",
          sourceJobUrl:
            "https://job-boards.greenhouse.io/coinbase/jobs/8334164",
        },
      ],
      qualityScore: 80,
      qualityBreakdown: { freshness: 15 },
    });

    expect(mapped.source).toBe("greenhouse");
    expect(mapped.freshnessScore).toBe(100);
    expect(mapped.experienceMinYears).toBe(1);

    const quality = qualityEngineService.evaluateJobQuality(mapped, [mapped]);
    expect(
      quality.trustFactors.find((f) => f.name === "Verified Provider Source")
        ?.met,
    ).toBe(true);
    expect(
      quality.trustFactors.find((f) => f.name === "Indexed Job Board")?.met,
    ).toBe(true);
    expect(quality.overallScore).toBeGreaterThanOrEqual(80);
  });

  it("avoids false substring skill matches and empty preferredLocation matches", () => {
    const userSkills: Skill[] = [
      {
        id: "s1",
        name: "React",
        level: "advanced",
        category: "framework",
        yearsOfExperience: 3,
        featured: true,
        createdAt: "",
        updatedAt: "",
      },
    ];

    // "C" and "Go" must NOT match "React"
    const skillMatch = matchEngineService.calculateSkillMatch(userSkills, [
      "C",
      "Go",
      "React",
    ]);
    expect(skillMatch.matched).toEqual(["React"]);
    expect(skillMatch.missing).toEqual(["C", "Go"]);
    expect(skillMatch.score).toBe(33);

    // Empty preferredLocation must not falsely say "Location matches preferred city ()"
    const emptyPref = {
      id: "p1",
      preferredRoles: [],
      preferredLocation: "",
      workMode: "onsite",
      expectedSalary: "12 LPA",
      salaryCurrency: "INR",
      noticePeriodDays: 30,
      willingToRelocate: false,
      createdAt: "",
      updatedAt: "",
    } as unknown as CareerPreference;

    const locMatch = matchEngineService.calculateLocationMatch(
      emptyPref,
      "Bengaluru, India",
      "onsite",
    );
    expect(locMatch.score).toBe(95);
    expect(locMatch.label).not.toContain("()");

    // City alias matching: Bangalore <-> Bengaluru
    const aliasLocMatch = matchEngineService.calculateLocationMatch(
      { ...emptyPref, preferredLocation: "Bangalore" },
      "Bengaluru, India",
      "hybrid",
    );
    expect(aliasLocMatch.score).toBe(100);
  });

  it("handles jobs with empty skillsRequired without showing a fake 100% skill match", () => {
    const job: Job = {
      id: "job-2",
      title: "Risk Operations Specialist",
      companyId: "co-1",
      companyInfo: {
        name: "Coinbase",
        logoUrl: null,
        industry: "Fintech",
        website: "https://coinbase.com",
      },
      location: "Hyderabad, India",
      remoteType: "hybrid",
      employmentType: "full-time",
      salaryMin: 860050,
      salaryMax: 860050,
      currency: "INR",
      experienceLevel: "entry",
      experienceMinYears: 1,
      skillsRequired: [],
      benefits: [],
      description: "Payments risk and fraud investigation role.",
      responsibilities: [],
      requirements: [],
      postedDate: new Date().toISOString(),
      expiryDate: null,
      source: "greenhouse",
      sourceJobId: "greenhouse-coinbase-1",
      externalApplyUrl: "https://boards.greenhouse.io/coinbase/jobs/1",
      trustScore: 85,
      freshnessScore: 95,
      isSaved: false,
      isApplied: false,
      viewedAt: null,
    };

    const userSkills: Skill[] = [
      {
        id: "s1",
        name: "TypeScript",
        level: "advanced",
        category: "language",
        yearsOfExperience: 2,
        featured: true,
        createdAt: "",
        updatedAt: "",
      },
    ];
    const edu: Education[] = [
      {
        id: "e1",
        institution: "IIT",
        degree: "B.Tech",
        fieldOfStudy: "CS",
        startDate: "2018-07-01",
        endDate: "2022-05-01",
        currentStudy: false,
        description: null,
        createdAt: "",
        updatedAt: "",
      },
    ];

    const report = matchEngineService.calculateOverallMatch(
      userSkills,
      edu,
      null,
      0,
      job,
      90,
    );

    expect(report.skills.score).toBe(50);
    expect(report.experience.score).toBe(80); // 0 yrs vs 1+ yr requirement
    expect(
      report.reasons.some((r) => r.text.includes("No explicit skill tags")),
    ).toBe(true);
  });
});
