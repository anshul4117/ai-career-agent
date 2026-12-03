import { JobNormalizerService } from "./job-normalizer.service";
import { JobSpamDetectorService } from "./job-spam-detector.service";
import { JobAnomalyDetectorService } from "./job-anomaly-detector.service";
import { JobQualityScorerService } from "./job-quality-scorer.service";
import { RawJobInput } from "./types/job-pipeline.types";
import { SalaryPeriod, WorkMode } from "@prisma/client";

describe("Job Pipeline Services", () => {
  let normalizer: JobNormalizerService;
  let spamDetector: JobSpamDetectorService;
  let anomalyDetector: JobAnomalyDetectorService;
  let qualityScorer: JobQualityScorerService;

  beforeEach(() => {
    normalizer = new JobNormalizerService();
    spamDetector = new JobSpamDetectorService();
    anomalyDetector = new JobAnomalyDetectorService();
    qualityScorer = new JobQualityScorerService();
  });

  describe("JobNormalizerService", () => {
    it("should normalize title, slug, and extract technical skills", () => {
      const raw: RawJobInput = {
        externalId: "ext-1",
        source: "WELLFOUND",
        title: "Senior Full Stack Dev (React/Node)",
        companyName: "TechCorp Labs",
        description:
          "We are looking for a dev with experience in React, TypeScript, Node.js, and PostgreSQL.",
        applyUrl: "https://techcorp.com/apply",
      };

      const normalized = normalizer.normalize(raw);

      expect(normalized.title).toBe("Senior Full Stack Dev (React/Node)");
      expect(normalized.companySlug).toBe("techcorp-labs");
      expect(normalized.skillsRequired).toContain("React");
      expect(normalized.skillsRequired).toContain("TypeScript");
      expect(normalized.skillsRequired).toContain("Node.js");
      expect(normalized.skillsRequired).toContain("PostgreSQL");
      expect(normalized.fingerprint).toBeDefined();
    });

    it("should generate identical fingerprints for same company, title, and location regardless of casing", () => {
      const fp1 = normalizer.computeFingerprint(
        "Frontend Engineer",
        "Stripe",
        "Remote",
      );
      const fp2 = normalizer.computeFingerprint(
        "frontend engineer",
        "stripe",
        "remote - anywhere",
      );

      expect(fp1).toBe(fp2);
    });

    it("should accurately detect Indian tech hubs and Pan-India opportunities", () => {
      expect(
        normalizer.detectIsIndiaJob(
          "Bangalore, India",
          "SDE 1",
          "Work in Bengaluru",
        ),
      ).toBe(true);
      expect(
        normalizer.detectIsIndiaJob(
          "Gurgaon, Haryana",
          "Frontend Dev",
          "Gurugram office",
        ),
      ).toBe(true);
      expect(
        normalizer.detectIsIndiaJob(
          "Remote - India",
          "Backend Engineer",
          "WFH in India",
        ),
      ).toBe(true);
      expect(
        normalizer.detectIsIndiaJob(
          "Hyderabad",
          "Cloud Engineer",
          "Hyderabad office",
        ),
      ).toBe(true);
      expect(
        normalizer.detectIsIndiaJob(
          "San Francisco, CA",
          "Staff Engineer",
          "Silicon valley office",
        ),
      ).toBe(false);
      expect(
        normalizer.detectIsIndiaJob("Berlin, Germany", "DevOps", "Berlin team"),
      ).toBe(false);
    });

    it("should decode HTML-encoded Greenhouse descriptions and extract sections cleanly", () => {
      const raw: RawJobInput = {
        externalId: "greenhouse-coinbase-1",
        source: "COMPANY",
        title: "Payments Risk Analyst II",
        companyName: "Coinbase",
        location: "Hyderabad, India",
        description: `&lt;div class=&quot;content-intro&quot;&gt;&lt;p&gt;Ready to do the most impactful work? At&amp;nbsp;&lt;a href=&quot;https://www.coinbase.com/?a=1&amp;amp;b=2&quot;&gt;Coinbase&lt;/a&gt;, we&#39;re building the future.&lt;/p&gt;&lt;/div&gt;&lt;p&gt;&lt;strong&gt;Responsibilities:&lt;/strong&gt;&lt;/p&gt;
&lt;ul&gt;
&lt;li&gt;Conduct detailed reviews of escalated customer accounts.&lt;/li&gt;
&lt;li&gt;Analyze fraud trends and patterns in payment activities.&lt;/li&gt;
&lt;/ul&gt;
&lt;p&gt;&lt;strong&gt;&amp;nbsp;&lt;/strong&gt;&lt;/p&gt;
&lt;p&gt;&lt;strong&gt;Requirements:&lt;/strong&gt;&lt;/p&gt;
&lt;ul&gt;
&lt;li&gt;Minimum of 1 year of experience in payments risk.&lt;/li&gt;
&lt;li&gt;Proficiency in English communication.&lt;/li&gt;
&lt;/ul&gt;
&lt;div class=&quot;pay-range&quot;&gt;&lt;span&gt;₹860,050&lt;/span&gt;&lt;span class=&quot;divider&quot;&gt;&amp;mdash;&lt;/span&gt;&lt;span&gt;₹860,050 INR&lt;/span&gt;&lt;/div&gt;
&lt;div class=&quot;content-conclusion&quot;&gt;&lt;ul&gt;&lt;li&gt;Equal Opportunity Employer: Coinbase is an Equal Opportunity Employer.&lt;/li&gt;&lt;/ul&gt;&lt;/div&gt;`,
        applyUrl: "https://boards.greenhouse.io/coinbase/jobs/1",
      };

      const normalized = normalizer.normalize(raw);

      expect(normalized.description).not.toContain("&lt;");
      expect(normalized.description).not.toContain("&gt;");
      expect(normalized.description).not.toContain("&quot;");
      expect(normalized.description).not.toContain("&nbsp;");
      expect(normalized.description).not.toContain("<div");
      expect(normalized.description).toContain(
        "At Coinbase, we're building the future.",
      );
      expect(normalized.description).toContain("₹860,050—₹860,050 INR");
      expect(normalized.responsibilities).toEqual([
        "Conduct detailed reviews of escalated customer accounts.",
        "Analyze fraud trends and patterns in payment activities.",
      ]);
      expect(normalized.requirements).toEqual([
        "Minimum of 1 year of experience in payments risk.",
        "Proficiency in English communication.",
      ]);
    });

    it("should normalize raw HTML descriptions while preserving plain markdown comparisons", () => {
      const htmlRaw: RawJobInput = {
        externalId: "remotive-1",
        source: "REMOTIVE",
        title: "Senior Backend Engineer",
        companyName: "Acme",
        description: `<h2><strong>About Acme</strong></h2><p>We build cloud systems.<br/>Join us today.</p><ul><li><p>Design APIs in TypeScript &amp; Go</p></li></ul>`,
        applyUrl: "https://acme.com/jobs/1",
      };

      const htmlNormalized = normalizer.normalize(htmlRaw);
      expect(htmlNormalized.description).toBe(
        "### About Acme\n\nWe build cloud systems.\nJoin us today.\n\n- Design APIs in TypeScript & Go",
      );

      const mdRaw: RawJobInput = {
        externalId: "india-tech-1",
        source: "COMPANY",
        title: "SDE",
        companyName: "Zepto",
        description:
          "### Responsibilities\n- Write tests with coverage >80% and latency <100ms.",
        applyUrl: "https://zeptonow.com/careers",
      };

      const mdNormalized = normalizer.normalize(mdRaw);
      expect(mdNormalized.description).toContain(">80%");
      expect(mdNormalized.description).toContain("<100ms");
    });
  });

  describe("JobSpamDetectorService", () => {
    it("should flag payment and upfront fee scams with high spam score", () => {
      const raw: RawJobInput = {
        externalId: "spam-1",
        source: "TELEGRAM",
        title: "EARN 50000 DAILY WORK FROM HOME",
        companyName: "Quick Cash",
        description:
          "Pay upfront registration fee 2000 INR to start. Contact on WhatsApp or Telegram @fastcash.",
        applyUrl: "http://bit.ly/scam-link",
      };

      const normalized = normalizer.normalize(raw);
      const result = spamDetector.detectSpam(normalized);

      expect(result.isSpam).toBe(true);
      expect(result.spamScore).toBeGreaterThanOrEqual(0.4);
      expect(result.reasons.length).toBeGreaterThan(0);
    });

    it("should pass legitimate engineering roles with zero or minimal spam score", () => {
      const raw: RawJobInput = {
        externalId: "clean-1",
        source: "COMPANY",
        title: "Senior Backend Engineer",
        companyName: "Acme Cloud",
        description:
          "Design distributed microservices with Go and PostgreSQL. Full medical insurance and equity.",
        applyUrl: "https://acme.com/careers/backend",
      };

      const normalized = normalizer.normalize(raw);
      const result = spamDetector.detectSpam(normalized);

      expect(result.isSpam).toBe(false);
      expect(result.spamScore).toBeLessThan(0.4);
    });
  });

  describe("JobAnomalyDetectorService", () => {
    it("should detect inverted salary where min exceeds max", () => {
      const raw: RawJobInput = {
        externalId: "anom-1",
        source: "COMPANY",
        title: "DevOps Engineer",
        companyName: "CloudTech",
        salaryMin: 5000000,
        salaryMax: 2000000,
        description: "Kubernetes and Terraform operations.",
        applyUrl: "https://cloudtech.com/jobs/1",
      };

      const normalized = normalizer.normalize(raw);
      const result = anomalyDetector.detectAnomalies(normalized);

      expect(result.isAnomaly).toBe(true);
      expect(result.anomalyReasons[0]).toContain(
        "minimum salary exceeds maximum",
      );
    });

    it("should detect unrealistic experience requirements exceeding 25 years", () => {
      const raw: RawJobInput = {
        externalId: "anom-2",
        source: "COMPANY",
        title: "Junior React Developer (30+ years experience)",
        companyName: "Enterprise LLC",
        description: "Requires 30+ years of React experience.",
        applyUrl: "https://enterprise.com/jobs/junior",
      };

      const normalized = normalizer.normalize(raw);
      const result = anomalyDetector.detectAnomalies(normalized);

      expect(result.isAnomaly).toBe(true);
      expect(
        result.anomalyReasons.some((r) => r.includes("exceeding 25 years")),
      ).toBe(true);
    });
  });

  describe("JobQualityScorerService", () => {
    it("should compute comprehensive 0-100 score across 6 dimensions", () => {
      const raw: RawJobInput = {
        externalId: "qual-1",
        source: "YC",
        title: "Staff Software Engineer",
        companyName: "Stripe",
        companyWebsite: "https://stripe.com",
        companyLogo: "https://stripe.com/logo.png",
        salaryMin: 3500000,
        salaryMax: 5000000,
        currency: "INR",
        salaryPeriod: SalaryPeriod.YEARLY,
        workMode: WorkMode.REMOTE,
        description: `### Responsibilities
- Architect globally distributed financial payment engines handling billions of dollars.
- Build resilient fault-tolerant systems in Go and TypeScript.

### Requirements
- 6+ years of distributed backend systems experience with PostgreSQL and Kafka.
- Experience with high-availability transaction processing.

### Benefits
- Comprehensive medical, dental, and vision insurance.
- Flexible remote work and generous 401k matching.`,
        applyUrl: "https://stripe.com/jobs/staff-eng",
        postedAt: new Date(),
      };

      const normalized = normalizer.normalize(raw);
      const result = qualityScorer.calculateQuality(normalized);

      expect(result.qualityScore).toBeGreaterThanOrEqual(70);
      expect(result.breakdown.companyCredibility).toBe(20);
      expect(result.breakdown.applyLinkValidity).toBe(15);
      expect(result.breakdown.salaryTransparency).toBe(10);
      expect(result.breakdown.freshness).toBe(15);
    });
  });
});
