# Publisher Lens

AI-powered content automation platform that transforms verified news articles into publish-ready multi-format content while maintaining authentic brand voice.

## Features

- **House Lens System** - Define your brand's unique voice, audience, and editorial perspective across 6 structured sections
- **Multi-Format Output** - Generate content for video, audio, text, and graphic formats
- **AI-Powered Workflow** - Automated angle generation, style selection, storyboarding, and final content creation
- **Version Control** - Track and compare multiple versions of angles, styles, and storyboards
- **Inline Editing** - Edit generated content directly within the platform
- **Content Refinement** - Refine outputs with presets (Shorter, Longer, More Casual, More Formal, Add Data, More Story)

## Tech Stack

- **Framework**: Next.js 14 (App Router)
- **Language**: TypeScript
- **Styling**: Tailwind CSS
- **Database**: Supabase (PostgreSQL + Auth + RLS)
- **AI**: OpenRouter API (Claude Sonnet 4)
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

# OpenRouter (AI)
OPENROUTER_API_KEY=your_openrouter_api_key

# Optional: Gemini (for alternative AI features)
NEXT_PUBLIC_GEMINI_API_KEY=your_gemini_api_key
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
│   │   └── runs/[id]/     # Run-specific endpoints (angles, styles, storyboard, content)
│   ├── auth/              # Authentication pages
│   └── dashboard/         # Dashboard pages (lens, articles, create, history, settings)
├── components/            # React components
│   ├── dashboard/         # Dashboard-specific components
│   ├── lens/             # Lens management components
│   ├── ui/               # Reusable UI components
│   └── wizard/           # Content creation wizard steps
├── lib/                   # Utilities and configurations
│   ├── ai/               # AI integration (OpenRouter, system prompts)
│   ├── lens/             # Lens parsing and validation
│   └── supabase/         # Supabase client configuration
└── types/                # TypeScript type definitions
```

## Content Creation Workflow

1. **Select Article** - Choose a verified news article from the library
2. **Choose Lens** - Select your House Lens (brand voice profile)
3. **Pick Format** - Choose output format (video, audio, text, graphic)
4. **Generate Angles** - AI generates 3-5 story angles based on your lens
5. **Select Style** - Choose from AI-generated storytelling styles
6. **Review Storyboard** - Review and edit the production blueprint
7. **Generate Content** - Create final publish-ready content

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

## Database Schema

Key tables:
- `publishers` - User accounts
- `lenses` - House Lens definitions
- `lens_versions` - Versioned lens content (JSON payload)
- `news` - Source news articles
- `format_specs` - Output format specifications
- `runs` - Content generation sessions
- `artifacts` - Generated content (angles, styles, storyboards)
- `content_outputs` - Final generated content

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
