import {
  formatJobDescription,
  getJobDescriptionSnippet,
  parseJobDescriptionBlocks,
} from "../utils/job-description";

describe("job-description utils", () => {
  it("decodes HTML-encoded Greenhouse markup into structured blocks", () => {
    const raw = `&lt;div class=&quot;content-intro&quot;&gt;&lt;p&gt;At&amp;nbsp;&lt;a href=&quot;https://www.coinbase.com/?a=1&amp;amp;b=2&quot;&gt;Coinbase&lt;/a&gt;, we&#39;re building.&lt;/p&gt;&lt;/div&gt;&lt;p&gt;&lt;strong&gt;Responsibilities:&lt;/strong&gt;&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Conduct reviews.&lt;/li&gt;&lt;li&gt;Analyze trends.&lt;/li&gt;&lt;/ul&gt;&lt;p&gt;&lt;strong&gt;#&lt;span&gt;P78940&lt;/span&gt;&lt;/strong&gt;&lt;/p&gt;&lt;div class=&quot;pay-range&quot;&gt;&lt;span&gt;₹860,050&lt;/span&gt;&lt;span&gt;&amp;mdash;&lt;/span&gt;&lt;span&gt;₹860,050 INR&lt;/span&gt;&lt;/div&gt;`;

    const formatted = formatJobDescription(raw);
    expect(formatted).toContain("At Coinbase, we're building.");
    expect(formatted).toContain("₹860,050—₹860,050 INR");
    expect(formatted).not.toContain("&lt;");
    expect(formatted).not.toContain("&quot;");

    const blocks = parseJobDescriptionBlocks(raw);
    expect(blocks).toEqual([
      { type: "paragraph", text: "At Coinbase, we're building." },
      { type: "heading", text: "Responsibilities" },
      { type: "bullets", items: ["Conduct reviews.", "Analyze trends."] },
      { type: "paragraph", text: "#P78940" },
      { type: "paragraph", text: "₹860,050—₹860,050 INR" },
    ]);
  });

  it("creates clean single-line snippets for job cards", () => {
    const snippet = getJobDescriptionSnippet(
      "### About Zepto\n- Build fast APIs with >80% coverage.\n- Scale systems.",
    );
    expect(snippet).toBe(
      "About Zepto Build fast APIs with >80% coverage. Scale systems.",
    );
  });

  it("parses markdown headings, numbered lists, and paragraphs safely", () => {
    const blocks = parseJobDescriptionBlocks(
      "### About Team\nWe ship fast.\n\n1. First step\n2. Second step",
    );
    expect(blocks).toEqual([
      { type: "heading", text: "About Team" },
      { type: "paragraph", text: "We ship fast." },
      { type: "numbered", items: ["First step", "Second step"] },
    ]);
  });
});
