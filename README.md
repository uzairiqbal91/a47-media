# A47 Media Workbench

*Last Updated: February 11, 2026*

AI-powered content automation platform that transforms verified news articles into publish-ready multi-format content while maintaining authentic brand voice.

## Features

- **House Lens System** - Define your brand's unique voice, audience, and editorial perspective across 6 structured sections
- **Multi-Format Output** - Generate content for video, audio, text, and graphic formats
- **6-Step Content Wizard** - Streamlined pipeline: article selection, lens, format, angles, storyboard, content generation
- **Keyword Web Search** - Search the web for trending articles via Grok, with deep research and AI summarization
- **Carousel Generation** - Two-step AI pipeline (template structure assignment → copy generation) with dynamic template selection from database
- **Figma Template Integration** - Upload Figma JSON templates, edit layers, render images with per-user ownership
- **Progressive Image Loading** - n8n generates carousel images with "X of Y" real-time progress via DB trigger
- **Version Control** - Track and compare multiple versions of angles, storyboards, and content
- **Inline Editing** - Edit generated storyboards directly within the platform
- **Content Refinement** - Refine outputs with 6 presets (Shorter, Longer, More Casual, More Formal, Add Data, More Story)

## Tech Stack

- **Framework**: Next.js 14 (App Router)
- **Language**: TypeScript
- **Styling**: Tailwind CSS
- **Database**: Supabase (PostgreSQL + Auth + RLS)
- **AI**: OpenRouter API (Claude Sonnet 4.5) + Grok (x-ai, keyword search) + Gemini (infographics)
- **State Management**: Zustand + React Query
- **Deployment**: Vercel

## Prerequisites

- Node.js 18+
- npm or yarn
- Supabase account
- OpenRouter API key

## Local Development

### 1. Clone the repository

```bash
git clone https://github.com/your-username/a47-newsroom-platform-andre.git
cd a47-newsroom-platform-andre
```

### 2. Install dependencies

```bash
npm install
```

### 3. Set up environment variables

Create a `.env.local` file in the root directory:

```env
# Supabase
NEXT_PUBLIC_SUPABASE_URL=your_supabase_project_url
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key
SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_key

# AI
OPENROUTER_API_KEY=your_openrouter_api_key
NEXT_PUBLIC_GEMINI_API_KEY=your_gemini_api_key

# n8n Image Generation
N8N_GRAPHIC_WEBHOOK_URL=your_n8n_webhook_url
N8N_CALLBACK_SECRET=your_n8n_callback_secret

# Figma Backend
FIGMA_API_URL=http://your-figma-backend:8200
```

### 4. Set up Supabase

1. Create a new Supabase project at [supabase.com](https://supabase.com)
2. Run the database migrations (found in `supabase/migrations/`)
3. Enable Row Level Security (RLS) on all tables
4. Configure authentication providers as needed

### 5. Run the development server

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

## Project Structure

```
src/
├── app/                    # Next.js App Router pages
│   ├── api/               # API routes
│   │   ├── runs/[id]/     # Run endpoints (angles, storyboard, content)
│   │   ├── search/        # Keyword search + article processing
│   │   ├── figma/         # Figma template proxy routes
│   │   └── webhook/       # n8n webhook proxy
│   ├── auth/              # Authentication pages
│   └── dashboard/         # Dashboard pages
│       ├── templates/     # Figma template management
│       └── ...            # lens, articles, history, create, etc.
├── components/            # React components
│   ├── dashboard/         # Dashboard components
│   ├── wizard/            # 6-step wizard + keyword search
│   ├── figma/             # Figma template components
│   ├── lens/              # Lens management components
│   └── ui/                # Reusable UI components
├── lib/                   # Utilities and configurations
│   ├── ai/               # AI integration (OpenRouter, prompts by domain)
│   ├── templates/         # Template selection + formatting for AI
│   ├── figma/             # Figma backend client + storage
│   ├── lens/             # Lens parsing and validation
│   ├── supabase/          # Supabase client configuration
│   └── webhooks/          # n8n webhook client
└── types/                # TypeScript type definitions
```

## Content Creation Workflow

1. **Select Article** - Browse editorial articles or search the web for trending stories
2. **Choose Lens** - Select your House Lens (brand voice profile)
3. **Pick Format** - Choose output format (video, audio, text, graphic)
4. **Generate Angles** - AI generates 3-5 story angles based on your lens
5. **Review Storyboard** - Review and edit the AI-generated production blueprint
6. **Generate Content** - Create final publish-ready content with refinement options

## Database Schema

Key tables:
- `publishers` - User accounts
- `lenses` / `lens_versions` - House Lens definitions (JSON payload)
- `news` - Source articles (editorial + user-searched, with `source_type` column)
- `format_specs` - Output format specifications
- `runs` - Content generation sessions
- `artifacts` - Generated content (angles, storyboards)
- `content_outputs` - Final content (text, carousel_structure, carousel_copy, generated_image_urls)
- `templates` - Carousel template definitions (with `selection_criteria` JSONB)
- `user_templates` - Per-user Figma template ownership (with RLS)
- `brand_kits` - Brand assets
- `automations` - Scheduled generation (UI only)
- `notifications` - User notifications

See [ARCHITECTURE.md](ARCHITECTURE.md) for full schema details.

## Available Scripts

```bash
npm run dev      # Start development server
npm run build    # Build for production
npm run start    # Start production server
npm run lint     # Run ESLint
```

## Deployment

### Vercel (Recommended)

1. Push your code to GitHub
2. Import the project in [Vercel](https://vercel.com)
3. Add environment variables in Vercel dashboard
4. Deploy

### Manual Deployment

```bash
npm run build
npm run start
```

## Environment Variables for Production

| Variable | Description |
|----------|-------------|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anonymous key (public) |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service role key (server-side only) |
| `OPENROUTER_API_KEY` | OpenRouter API key for AI features |
| `NEXT_PUBLIC_GEMINI_API_KEY` | Google Gemini API key (infographics) |
| `N8N_GRAPHIC_WEBHOOK_URL` | n8n webhook URL for image generation |
| `N8N_CALLBACK_SECRET` | n8n callback authentication secret |
| `FIGMA_API_URL` | Figma Backend URL for template processing |

## Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## License

This project is private and proprietary.

## Support

For support, please open an issue in the GitHub repository.
