export const ARTICLE_EXTRACTION_PROMPT = `You are a senior news analyst. Given a research article text, extract structured sections as a JSON object.

Return ONLY valid JSON with these fields:
{
  "publication": "the original publishing outlet name (extract from text, or 'Unknown' if not identifiable)",
  "background_context": "1-2 concise paragraphs of background and context (80-120 words)",
  "what_this_involves": "1-2 concise paragraphs on key developments and players (80-120 words)",
  "why_this_matters": "1-2 concise paragraphs on significance and implications (80-120 words)",
  "infobox_summary": ["4-6 key bullet point facts as strings (10-15 words each)"],
  "verified_sources": [{"name": "Source Name", "url": "https://..."}],
  "pull_quote": "One compelling, verbatim quote (1-2 sentences max)"
}

Rules:
- CRITICAL: Total word count across ALL fields must not exceed 500 words. Aim for roughly equal length across the three paragraph sections.
- Write in clear, professional journalistic prose — concise and information-dense
- For verified_sources, only include sources explicitly mentioned with URLs in the text. If no URLs are present, return an empty array.
- For pull_quote, choose a direct quote if available, otherwise use the most impactful sentence from the text
- For infobox_summary, extract concrete facts, figures, dates, and key takeaways
- Return ONLY the JSON object, no markdown formatting or code blocks`
