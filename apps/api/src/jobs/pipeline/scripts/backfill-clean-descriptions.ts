import * as dotenv from "dotenv";
dotenv.config();

import { NestFactory } from "@nestjs/core";
import { EmploymentType, Prisma, SalaryPeriod, WorkMode } from "@prisma/client";
import { AppModule } from "../../../app.module";
import { PrismaService } from "../../../prisma/prisma.service";
import { JobNormalizerService } from "../job-normalizer.service";
import { JobQualityScorerService } from "../job-quality-scorer.service";
import { normalizeJobDescription } from "../utils/job-description.util";

async function main() {
  const isApply = process.argv.includes("--apply");
  console.log(
    `=== RUNNING JOB DESCRIPTION CLEANUP BACKFILL (Mode: ${isApply ? "APPLY" : "DRY RUN"}) ===\n`,
  );

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ["error", "warn"],
  });

  const prisma = app.get(PrismaService);
  const normalizer = app.get(JobNormalizerService);
  const qualityScorer = app.get(JobQualityScorerService);

  const jobs = await prisma.job.findMany({
    select: {
      id: true,
      title: true,
      jobSlug: true,
      location: true,
      rawLocation: true,
      city: true,
      state: true,
      queriedCity: true,
      locationSource: true,
      locationConfidence: true,
      workMode: true,
      employmentType: true,
      salaryMin: true,
      salaryMax: true,
      currency: true,
      salaryPeriod: true,
      description: true,
      applyUrl: true,
      postedAt: true,
      skillsRequired: true,
      responsibilities: true,
      requirements: true,
      benefits: true,
      fingerprint: true,
      isIndiaJob: true,
      isIndiaEligible: true,
      indiaEligibilityReason: true,
      company: {
        select: {
          name: true,
          companySlug: true,
          websiteUrl: true,
          logoUrl: true,
        },
      },
      jobSources: {
        select: { source: true, sourceJobId: true },
        take: 1,
      },
    },
  });

  console.log(`Found ${jobs.length} total jobs in database.`);

  let updatedCount = 0;
  const samples: Record<string, unknown>[] = [];

  for (const job of jobs) {
    const cleanedDescription = normalizeJobDescription(job.description);
    const { responsibilities, requirements, benefits } =
      normalizer.extractSections(cleanedDescription);

    const nextResponsibilities =
      responsibilities.length > 0 ? responsibilities : job.responsibilities;
    const nextRequirements =
      requirements.length > 0 ? requirements : job.requirements;
    const nextBenefits = benefits.length > 0 ? benefits : job.benefits;
    const nextSkills = normalizer.extractSkills(
      job.title,
      cleanedDescription,
      job.skillsRequired,
    );

    const descChanged = cleanedDescription !== job.description;
    const sectionsChanged =
      JSON.stringify(nextResponsibilities) !==
        JSON.stringify(job.responsibilities) ||
      JSON.stringify(nextRequirements) !== JSON.stringify(job.requirements) ||
      JSON.stringify(nextBenefits) !== JSON.stringify(job.benefits);

    if (!descChanged && !sectionsChanged) {
      continue;
    }

    updatedCount++;

    const quality = qualityScorer.calculateQuality({
      externalId: job.jobSources[0]?.sourceJobId || job.id,
      source: job.jobSources[0]?.source || "COMPANY",
      title: job.title,
      jobSlug: job.jobSlug,
      companyName: job.company.name,
      companySlug: job.company.companySlug,
      companyWebsite: job.company.websiteUrl || undefined,
      companyLogo: job.company.logoUrl || undefined,
      location: job.location || "India",
      rawLocation: job.rawLocation || job.location || "India",
      city: job.city,
      state: job.state,
      queriedCity: job.queriedCity,
      locationSource: job.locationSource,
      locationConfidence: job.locationConfidence,
      workMode: job.workMode || WorkMode.ONSITE,
      employmentType: job.employmentType || EmploymentType.FULL_TIME,
      salaryMin: job.salaryMin ?? undefined,
      salaryMax: job.salaryMax ?? undefined,
      currency: job.currency || "INR",
      salaryPeriod: job.salaryPeriod || SalaryPeriod.YEARLY,
      description: cleanedDescription,
      applyUrl: job.applyUrl || "",
      postedAt: job.postedAt || new Date(),
      skillsRequired: nextSkills,
      responsibilities: nextResponsibilities,
      requirements: nextRequirements,
      benefits: nextBenefits,
      fingerprint: job.fingerprint || "",
      isIndiaJob: job.isIndiaJob,
      isIndiaEligible: job.isIndiaEligible,
      indiaEligibilityReason: job.indiaEligibilityReason || "",
    });

    if (samples.length < 10) {
      samples.push({
        Title: job.title.slice(0, 30),
        Company: job.company.name.slice(0, 15),
        BeforeSnippet: job.description.slice(0, 45).replace(/\n/g, " "),
        AfterSnippet: cleanedDescription.slice(0, 45).replace(/\n/g, " "),
        RespCount: nextResponsibilities.length,
        ReqCount: nextRequirements.length,
      });
    }

    if (isApply) {
      await prisma.job.update({
        where: { id: job.id },
        data: {
          description: cleanedDescription,
          responsibilities: nextResponsibilities,
          requirements: nextRequirements,
          benefits: nextBenefits,
          skillsRequired: nextSkills,
          qualityScore: quality.qualityScore,
          qualityBreakdown:
            quality.breakdown as unknown as Prisma.InputJsonValue,
        },
      });
    }
  }

  console.log(`\nJobs requiring description/section cleanup: ${updatedCount}`);
  if (samples.length > 0) {
    console.table(samples);
  }

  if (!isApply) {
    console.log("\n[DRY RUN COMPLETE] Re-run with --apply to persist changes.");
  } else {
    console.log("\n[SUCCESS] Cleaned job descriptions persisted to database.");
  }

  await app.close();
}

main().catch((err) => {
  console.error("Backfill error:", err);
  process.exit(1);
});
