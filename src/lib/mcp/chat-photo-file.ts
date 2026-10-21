import { z } from 'zod'

/** ChatGPT Apps SDK file param. Top-level only; nested file fields are not passed through. */
export const mcpOpenAiFileSchema = z.strictObject({
  download_url: z.string().trim().url().max(2000),
  file_id: z.string().trim().min(1).max(200),
  mime_type: z.string().trim().max(100).optional(),
  file_name: z.string().trim().max(300).optional(),
})

export type McpOpenAiFile = z.infer<typeof mcpOpenAiFileSchema>
