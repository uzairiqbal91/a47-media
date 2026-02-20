'use client'

import { AnimatePresence, motion } from 'motion/react'
import { panelSwap } from '@/lib/animations'
import { Newspaper, Layout, Eye, Target, BookOpen, Zap } from 'lucide-react'
import type { WizardData } from './ContentWizard'
import Image from 'next/image'

interface DynamicHubProps {
  currentStepId: string
  wizardData: WizardData
}

export function DynamicHub({ currentStepId, wizardData }: DynamicHubProps) {
  return (
    <div className="h-full flex items-center justify-center p-8">
      <AnimatePresence mode="wait">
        <motion.div
          key={currentStepId + (wizardData.article?.news_id || '') + (wizardData.format?.id || '') + (wizardData.lens?.id || '')}
          initial={{ opacity: 0, x: 20 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -20 }}
          transition={panelSwap}
          className="w-full max-w-md"
        >
          {renderPreview(currentStepId, wizardData)}
        </motion.div>
      </AnimatePresence>
    </div>
  )
}

function renderPreview(stepId: string, wizardData: WizardData) {
  switch (stepId) {
    case 'article':
      if (wizardData.article) {
        return <ArticlePreview article={wizardData.article} />
      }
      return (
        <PlaceholderCard
          icon={<Newspaper className="w-7 h-7" />}
          title="Select Source"
          description="Choose an article to transform into branded content"
        />
      )

    case 'format':
      if (wizardData.format) {
        return <FormatPreview format={wizardData.format} />
      }
      return (
        <PlaceholderCard
          icon={<Layout className="w-7 h-7" />}
          title="Choose Format"
          description="Select the output format for your content"
        />
      )

    case 'lens':
      if (wizardData.lens) {
        return <LensPreview lens={wizardData.lens} />
      }
      return (
        <PlaceholderCard
          icon={<Eye className="w-7 h-7" />}
          title="Apply House Lens"
          description="Choose your brand voice to apply"
        />
      )

    case 'angles':
      if (wizardData.angles && wizardData.selectedAngle !== null) {
        const angle = wizardData.angles[wizardData.selectedAngle]
        return (
          <div className="rounded-[40px] bg-white shadow-2xl p-8">
            <div className="w-12 h-12 rounded-xl bg-[#FF3C51]/10 flex items-center justify-center mb-5">
              <Target className="w-6 h-6 text-[#FF3C51]" />
            </div>
            <h3 className="text-lg font-bold font-['Saira_Semi_Condensed',sans-serif] text-foreground mb-2">
              {angle?.angle_title || angle?.title || 'Selected Angle'}
            </h3>
            <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif] line-clamp-4">
              {angle?.one_sentence_thesis || angle?.description}
            </p>
          </div>
        )
      }
      return (
        <PlaceholderCard
          icon={<Target className="w-7 h-7" />}
          title="Story Angles"
          description="AI is generating unique perspectives for your content"
        />
      )

    case 'storyboard':
      return (
        <PlaceholderCard
          icon={<BookOpen className="w-7 h-7" />}
          title="Content Blueprint"
          description="Review and refine the narrative structure"
        />
      )

    case 'content':
      return (
        <PlaceholderCard
          icon={<Zap className="w-7 h-7" />}
          title="Generate Content"
          description="Creating your final branded output"
        />
      )

    default:
      return null
  }
}

function PlaceholderCard({
  icon,
  title,
  description,
}: {
  icon: React.ReactNode
  title: string
  description: string
}) {
  return (
    <div className="rounded-[40px] bg-white shadow-2xl p-10 text-center">
      <div className="w-16 h-16 rounded-2xl bg-[#FF3C51]/10 flex items-center justify-center mx-auto mb-6 text-[#FF3C51]">
        {icon}
      </div>
      <h3 className="text-xl font-bold font-['Saira_Semi_Condensed',sans-serif] text-foreground mb-2">
        {title}
      </h3>
      <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
        {description}
      </p>
    </div>
  )
}

function ArticlePreview({ article }: { article: any }) {
  return (
    <div className="rounded-[40px] bg-white shadow-2xl overflow-hidden">
      {article.image_scrape_url && (
        <div className="relative h-48 bg-muted">
          <Image
            src={article.image_scrape_url}
            alt=""
            fill
            className="object-cover"
            sizes="400px"
            unoptimized
          />
        </div>
      )}
      <div className="p-8">
        {article.category && (
          <span className="text-xs font-bold text-[#FF3C51] uppercase tracking-wider font-['Montserrat',sans-serif]">
            {article.category}
          </span>
        )}
        <h3 className="text-lg font-bold font-['Saira_Semi_Condensed',sans-serif] text-foreground mt-2 line-clamp-3">
          {article.title}
        </h3>
        {article.summary && (
          <p className="text-sm text-muted-foreground mt-3 line-clamp-3 font-['Montserrat',sans-serif]">
            {article.summary}
          </p>
        )}
        <div className="mt-4 pt-4 border-t border-border">
          <div className="flex items-center gap-2">
            <div className="w-2 h-2 rounded-full bg-emerald-500" />
            <span className="text-xs font-semibold text-emerald-600 font-['Montserrat',sans-serif]">
              Source Selected
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}

function FormatPreview({ format }: { format: any }) {
  return (
    <div className="rounded-[40px] bg-white shadow-2xl p-8 text-center">
      <div className="w-16 h-16 rounded-2xl bg-[#12122E] flex items-center justify-center mx-auto mb-6">
        <Layout className="w-7 h-7 text-white" />
      </div>
      <h3 className="text-lg font-bold font-['Saira_Semi_Condensed',sans-serif] text-foreground">
        {format.spec_name}
      </h3>
      <p className="text-sm text-muted-foreground mt-2 font-['Montserrat',sans-serif] capitalize">
        {format.format}
      </p>
      {format.spec_details?.notes && (
        <p className="text-xs text-muted-foreground mt-3 font-['Montserrat',sans-serif]">
          {format.spec_details.notes}
        </p>
      )}
      <div className="mt-6 pt-4 border-t border-border">
        <div className="flex items-center gap-2 justify-center">
          <div className="w-2 h-2 rounded-full bg-emerald-500" />
          <span className="text-xs font-semibold text-emerald-600 font-['Montserrat',sans-serif]">
            Format Selected
          </span>
        </div>
      </div>
    </div>
  )
}

function LensPreview({ lens }: { lens: any }) {
  const payload = lens.lens_versions?.[0]?.json_payload
  return (
    <div className="rounded-[40px] bg-white shadow-2xl p-8">
      <div className="w-16 h-16 rounded-2xl bg-[#12122E] flex items-center justify-center mx-auto mb-6">
        <Eye className="w-7 h-7 text-white" />
      </div>
      <h3 className="text-lg font-bold font-['Saira_Semi_Condensed',sans-serif] text-foreground text-center">
        {lens.name}
      </h3>
      {payload?.brand_voice && (
        <p className="text-sm text-muted-foreground mt-3 line-clamp-3 font-['Montserrat',sans-serif] text-center">
          {payload.brand_voice.slice(0, 150)}
          {payload.brand_voice.length > 150 ? '...' : ''}
        </p>
      )}
      <div className="mt-6 pt-4 border-t border-border">
        <div className="flex items-center gap-2 justify-center">
          <div className="w-2 h-2 rounded-full bg-emerald-500" />
          <span className="text-xs font-semibold text-emerald-600 font-['Montserrat',sans-serif]">
            Lens Applied
          </span>
        </div>
      </div>
    </div>
  )
}
