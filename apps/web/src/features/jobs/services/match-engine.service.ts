import type { Skill } from "@/features/profile/types/skill.types";
import type { CareerPreference } from "@/features/profile/types/career-preference.types";
import type { Education } from "@/features/profile/types/education.types";
import type { Job } from "../types/jobs.types";

export interface SkillMatchResult {
  score: number;
  matched: string[];
  missing: string[];
  additional: string[];
}

export interface SectionMatchResult {
  score: number;
  label: string;
}

export interface MatchReason {
  met: boolean;
  text: string;
}

export interface MatchReport {
  overallScore: number;
  overallLabel:
    | "Excellent Match"
    | "Great Match"
    | "Good Match"
    | "Fair Match"
    | "Low Match";
  skills: SkillMatchResult;
  experience: SectionMatchResult;
  education: SectionMatchResult;
  location: SectionMatchResult;
  salary: SectionMatchResult;
  quality: SectionMatchResult;
  reasons: MatchReason[];
  recommendations: string[];
}

function skillsMatch(a: string, b: string): boolean {
  const normA = a.trim().toLowerCase();
  const normB = b.trim().toLowerCase();
  if (!normA || !normB) return false;
  if (normA === normB) return true;

  // Guard short tokens like "c", "r", "go" from substring matching inside unrelated words like "react" or "mongodb"
  if (normA.length <= 3 || normB.length <= 3) {
    const escapedShort = (normA.length <= normB.length ? normA : normB).replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&",
    );
    const longer = normA.length <= normB.length ? normB : normA;
    return new RegExp(
      `(?:^|[^a-z0-9])${escapedShort}(?:[^a-z0-9]|$)`,
      "i",
    ).test(longer);
  }

  return normA.includes(normB) || normB.includes(normA);
}

function parseSalaryExpectation(raw?: string | null): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/,/g, "").trim().toLowerCase();
  const numMatch = cleaned.match(/(\d+(?:\.\d+)?)/);
  if (!numMatch) return null;

  let value = Number.parseFloat(numMatch[1]);
  if (Number.isNaN(value)) return null;

  if (/\b(lpa|lakh|lakhs|lac|lacs)\b/.test(cleaned)) {
    value *= 100000;
  } else if (/\bk\b/.test(cleaned)) {
    value *= 1000;
  }
  return value;
}

function formatCompactSalary(amount: number, currency: string): string {
  const symbol = currency.toUpperCase() === "INR" ? "₹" : "$";
  if (currency.toUpperCase() === "INR" && amount >= 100000) {
    return `${symbol}${(amount / 100000).toFixed(1).replace(/\.0$/, "")}L`;
  }
  return `${symbol}${Math.round(amount / 1000)}k`;
}

const CITY_ALIAS_GROUPS = [
  ["bangalore", "bengaluru"],
  ["gurgaon", "gurugram"],
  ["delhi", "new delhi", "ncr", "noida", "faridabad", "ghaziabad"],
  ["mumbai", "bombay", "navi mumbai", "thane"],
  ["trivandrum", "thiruvananthapuram"],
  ["mysore", "mysuru"],
];

function locationsOverlap(jobLoc: string, prefLoc: string): boolean {
  const jLower = jobLoc.trim().toLowerCase();
  const pLower = prefLoc.trim().toLowerCase();
  if (!jLower || !pLower) return false;
  if (jLower.includes(pLower) || pLower.includes(jLower)) return true;

  return CITY_ALIAS_GROUPS.some(
    (group) =>
      group.some((alias) => jLower.includes(alias)) &&
      group.some((alias) => pLower.includes(alias)),
  );
}

export const matchEngineService = {
  /**
   * Computes overlap between user profile skills and required listing skills
   */
  calculateSkillMatch(
    userSkills: Skill[],
    requiredSkills: string[],
    jobDescription?: string,
  ): SkillMatchResult {
    const cleanedRequired = requiredSkills.map((s) => s.trim()).filter(Boolean);

    if (cleanedRequired.length === 0) {
      const desc = jobDescription || "";
      const matchedFromDesc = desc
        ? userSkills
            .filter((s) => {
              const name = s.name.trim();
              if (!name) return false;
              const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
              return new RegExp(
                `(?:^|[^a-z0-9])${escaped}(?:[^a-z0-9]|$)`,
                "i",
              ).test(desc);
            })
            .map((s) => s.name)
        : [];

      const additional = userSkills
        .filter((s) => !matchedFromDesc.includes(s.name))
        .map((s) => s.name);

      if (matchedFromDesc.length > 0) {
        return {
          score: Math.min(100, 65 + matchedFromDesc.length * 10),
          matched: matchedFromDesc,
          missing: [],
          additional,
        };
      }

      return {
        score: 50,
        matched: [],
        missing: [],
        additional,
      };
    }

    const userSkillNames = userSkills.map((s) => s.name.trim()).filter(Boolean);
    const matched: string[] = [];
    const missing: string[] = [];

    cleanedRequired.forEach((req) => {
      const found = userSkillNames.find((u) => skillsMatch(u, req));
      if (found) {
        matched.push(req);
      } else {
        missing.push(req);
      }
    });

    const additional = userSkills
      .filter((s) => !cleanedRequired.some((req) => skillsMatch(req, s.name)))
      .map((s) => s.name);

    const score = Math.round((matched.length / cleanedRequired.length) * 100);

    return {
      score,
      matched,
      missing,
      additional,
    };
  },

  /**
   * Evaluates candidate years of experience against listing seniority requirements
   */
  calculateExperienceMatch(
    yearsOfExp: number,
    experienceLevelRequired: string,
    experienceMinYears?: number,
  ): SectionMatchResult {
    let requiredMin = 0;
    if (experienceMinYears !== undefined && experienceMinYears >= 0) {
      requiredMin = experienceMinYears;
    } else {
      switch (experienceLevelRequired.toLowerCase()) {
        case "entry":
          requiredMin = 0;
          break;
        case "mid":
          requiredMin = 2;
          break;
        case "senior":
          requiredMin = 5;
          break;
        case "lead":
          requiredMin = 9;
          break;
        default:
          requiredMin = 0;
      }
    }

    if (yearsOfExp >= requiredMin) {
      return {
        score: 100,
        label: `${yearsOfExp} yrs of experience meets/exceeds requirement (${requiredMin}+ yrs).`,
      };
    }

    const diff = requiredMin - yearsOfExp;
    if (diff === 1) {
      return {
        score: 80,
        label: `Only 1 year short of requirement (${requiredMin}+ yrs).`,
      };
    }
    if (diff === 2) {
      return {
        score: 60,
        label: `2 years short of requirement (${requiredMin}+ yrs).`,
      };
    }
    return {
      score: 30,
      label: `${diff} years short of requirement (${requiredMin}+ yrs).`,
    };
  },

  /**
   * Scans job descriptions for degree hints and checks against profile education credentials
   */
  calculateEducationMatch(
    userEducations: Education[],
    jobDescription: string,
  ): SectionMatchResult {
    if (userEducations.length === 0) {
      return {
        score: 50,
        label: "No educational credentials configured in profile.",
      };
    }

    const descLower = jobDescription.toLowerCase();
    const hasMasterReq =
      descLower.includes("master") ||
      descLower.includes("m.s") ||
      descLower.includes("post-grad");

    const userDegrees = userEducations.map((e) =>
      `${e.degree || ""} ${e.fieldOfStudy || ""}`.toLowerCase(),
    );
    const userHasMaster = userDegrees.some(
      (d) =>
        d.includes("master") ||
        d.includes("mtech") ||
        d.includes("m.tech") ||
        d.includes("ms") ||
        d.includes("mba"),
    );

    if (hasMasterReq && !userHasMaster) {
      return {
        score: 70,
        label:
          "Listing prefers a Master's degree; your profile lists lower credentials.",
      };
    }

    return {
      score: 100,
      label: "Educational background aligns with job criteria.",
    };
  },

  /**
   * Compares candidate location and remote/hybrid work preference with job mode
   */
  calculateLocationMatch(
    userPreferences: CareerPreference | null,
    jobLocation: string,
    jobRemoteType: string,
    fallbackPreferredLocation?: string,
    fallbackWorkPreference?: string,
  ): SectionMatchResult {
    if (jobRemoteType === "remote") {
      return {
        score: 100,
        label: "Remote posting matches flexible location criteria.",
      };
    }

    const preferredLocationRaw =
      userPreferences?.preferredLocation?.trim() ||
      fallbackPreferredLocation?.trim() ||
      "";
    const workPref =
      userPreferences?.workMode?.toLowerCase() ||
      fallbackWorkPreference?.toLowerCase() ||
      "";

    if (!preferredLocationRaw) {
      if (workPref && workPref === jobRemoteType.toLowerCase()) {
        return {
          score: 95,
          label: `Matches your ${jobRemoteType} work preference.`,
        };
      }
      return {
        score: 80,
        label: "Matches location criteria (no preferred city configured).",
      };
    }

    if (locationsOverlap(jobLocation, preferredLocationRaw)) {
      return {
        score: 100,
        label: `Location matches preferred city (${preferredLocationRaw}).`,
      };
    }

    return {
      score: 50,
      label: `Job is in ${jobLocation}; preferred location is ${preferredLocationRaw}.`,
    };
  },

  /**
   * Computes salary threshold match against preferred expectations
   */
  calculateSalaryMatch(
    userPreferences: CareerPreference | null,
    salaryMin: number | null,
    salaryMax: number | null,
    currency = "INR",
  ): SectionMatchResult {
    if (!userPreferences || !userPreferences.expectedSalary) {
      return {
        score: 90,
        label: "Matches compensation targets (no criteria configured).",
      };
    }

    if (salaryMin === null && salaryMax === null) {
      return { score: 80, label: "Compensation undisclosed by employer." };
    }

    const expected = parseSalaryExpectation(userPreferences.expectedSalary);
    if (expected === null) {
      return {
        score: 100,
        label: "Expected salary format could not be verified.",
      };
    }

    const upperBound = salaryMax ?? salaryMin;
    if (upperBound && expected > upperBound) {
      return {
        score: 60,
        label: `Expected salary (${formatCompactSalary(expected, currency)}) exceeds employer budget limit (${formatCompactSalary(upperBound, currency)}).`,
      };
    }

    return {
      score: 100,
      label: "Expected salary aligns with employer budget.",
    };
  },

  /**
   * Generates custom lists of reasons based on matches
   */
  generateReasons(
    skills: SkillMatchResult,
    exp: SectionMatchResult,
    edu: SectionMatchResult,
    loc: SectionMatchResult,
    sal: SectionMatchResult,
    qualityScore: number,
  ): MatchReason[] {
    const reasons: MatchReason[] = [];

    // Skills
    if (skills.matched.length === 0 && skills.missing.length === 0) {
      reasons.push({
        met: true,
        text: "No explicit skill tags listed on this posting.",
      });
    } else if (skills.score >= 80) {
      reasons.push({
        met: true,
        text: "Your core skills align strongly with listing requirements.",
      });
    } else if (skills.score >= 50) {
      reasons.push({
        met: true,
        text: `Matches ${skills.matched.length} key required skill tags.`,
      });
    } else {
      reasons.push({
        met: false,
        text: `Missing ${skills.missing.length} required skill tags.`,
      });
    }

    // Experience
    reasons.push({
      met: exp.score >= 80,
      text:
        exp.score >= 80
          ? "Experience duration meets or exceeds criteria."
          : "Requires additional years of experience.",
    });

    // Education
    if (edu.score >= 80) {
      reasons.push({
        met: true,
        text: "Education credentials match listing preferences.",
      });
    }

    // Location
    reasons.push({
      met: loc.score >= 80,
      text:
        loc.score >= 80
          ? "Job location aligns with your remote/city preferences."
          : "Location is outside preferred geography.",
    });

    // Salary
    if (sal.score >= 80) {
      reasons.push({
        met: true,
        text: "Employer salary limits meet expectation limits.",
      });
    } else {
      reasons.push({
        met: false,
        text: "Compensation is lower than expected target.",
      });
    }

    // Quality
    if (qualityScore >= 75) {
      reasons.push({ met: true, text: "High quality verified listing." });
    }

    return reasons;
  },

  /**
   * Recommends tutorials/training modules for missing skills
   */
  generateRecommendations(missingSkills: string[]): string[] {
    if (missingSkills.length === 0) {
      return ["Your skill profile is aligned with the listed requirements!"];
    }
    return missingSkills.map((s) => {
      const lower = s.toLowerCase();
      if (lower.includes("react"))
        return "Build a sample project in React and learn Hooks";
      if (lower.includes("node"))
        return "Learn Node.js event loops and create Express/Nest services";
      if (lower.includes("docker"))
        return "Learn Docker containerization and image tagging";
      if (lower.includes("aws"))
        return "Take AWS Cloud Practitioner or Solutions Architect training";
      if (lower.includes("kubernetes"))
        return "Study Kubernetes pods, deployments, and cluster management";
      if (lower.includes("redis"))
        return "Study Redis caching, rate limiters, and data structures";
      if (lower.includes("design"))
        return "Practice system design fundamentals (scaling, load balancers)";
      if (lower.includes("typescript"))
        return "Migrate a JavaScript codebase to TypeScript";
      return `Acquire hands-on experience and complete certification for ${s}`;
    });
  },

  /**
   * Evaluates overall match report by merging weighted components
   */
  calculateOverallMatch(
    userSkills: Skill[],
    userEducations: Education[],
    userPreferences: CareerPreference | null,
    yearsOfExp: number,
    job: Job,
    jobQualityScore: number,
    careerFallback?: { preferredLocation?: string; workPreference?: string },
  ): MatchReport {
    const skillsRes = this.calculateSkillMatch(
      userSkills,
      job.skillsRequired,
      job.description,
    );
    const expRes = this.calculateExperienceMatch(
      yearsOfExp,
      job.experienceLevel,
      job.experienceMinYears,
    );
    const eduRes = this.calculateEducationMatch(
      userEducations,
      job.description,
    );
    const locRes = this.calculateLocationMatch(
      userPreferences,
      job.location,
      job.remoteType,
      careerFallback?.preferredLocation,
      careerFallback?.workPreference,
    );
    const salRes = this.calculateSalaryMatch(
      userPreferences,
      job.salaryMin,
      job.salaryMax,
      job.currency,
    );

    // Weighted match calculation
    const weightedScore =
      skillsRes.score * 0.4 +
      expRes.score * 0.25 +
      eduRes.score * 0.1 +
      locRes.score * 0.1 +
      salRes.score * 0.05 +
      jobQualityScore * 0.1;

    const overallScore = Math.round(weightedScore);

    let overallLabel:
      | "Excellent Match"
      | "Great Match"
      | "Good Match"
      | "Fair Match"
      | "Low Match";
    if (overallScore >= 90) overallLabel = "Excellent Match";
    else if (overallScore >= 80) overallLabel = "Great Match";
    else if (overallScore >= 70) overallLabel = "Good Match";
    else if (overallScore >= 50) overallLabel = "Fair Match";
    else overallLabel = "Low Match";

    const reasons = this.generateReasons(
      skillsRes,
      expRes,
      eduRes,
      locRes,
      salRes,
      jobQualityScore,
    );
    const recommendations = this.generateRecommendations(skillsRes.missing);

    return {
      overallScore,
      overallLabel,
      skills: skillsRes,
      experience: expRes,
      education: eduRes,
      location: locRes,
      salary: salRes,
      quality: {
        score: jobQualityScore,
        label: jobQualityScore >= 75 ? "High Quality" : "Average Quality",
      },
      reasons,
      recommendations,
    };
  },
};
