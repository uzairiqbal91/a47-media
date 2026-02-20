'use client'

import Link from 'next/link'

const PLUGIN_URL = 'https://www.figma.com/community/plugin/1601619411524108730'

const steps = [
  {
    number: 1,
    title: 'Install the plugin',
    description: 'Click the button above to open the plugin in Figma Community, then click "Try it out" to install it.',
  },
  {
    number: 2,
    title: 'Run the plugin',
    description: 'Open any Figma file, right-click on the canvas → Plugins → Figmatic Template Exporter. Select your frames and click Export.',
  },
  {
    number: 3,
    title: 'Upload the exported JSON',
    description: 'The plugin generates a JSON file. Upload it on the Templates page to create your template.',
  },
]

export default function PluginPage() {
  return (
    <div className="p-8 max-w-3xl">
      {/* Back link */}
      <Link
        href="/dashboard/templates"
        className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-primary transition-colors mb-6"
      >
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
        </svg>
        Back to Templates
      </Link>

      {/* Header */}
      <h1 className="text-2xl font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif] mb-2">Figma Plugin</h1>
      <p className="text-muted-foreground mb-8">
        Install the Figma plugin from Figma Community to export your designs as templates.
      </p>

      {/* Install Card */}
      <div className="bg-white border rounded-2xl p-6 mb-10 flex items-center justify-between">
        <div>
          <h2 className="font-semibold text-foreground">Figmatic Template Exporter</h2>
          <p className="text-sm text-muted-foreground mt-1">Available on Figma Community</p>
        </div>
        <a
          href={PLUGIN_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full text-[10px] font-black uppercase tracking-[0.2em] bg-primary text-white hover:bg-primary/80 shadow-xl shadow-primary/20 transition-all duration-500 active:scale-95"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
          </svg>
          Install from Figma
        </a>
      </div>

      {/* Installation Steps */}
      <h2 className="text-lg font-bold text-foreground mb-5">Installation</h2>
      <div className="space-y-4">
        {steps.map((step) => (
          <div
            key={step.number}
            className="bg-white border rounded-xl p-5 flex gap-4"
          >
            <div className="flex-shrink-0 w-8 h-8 rounded-full bg-primary/10 text-primary font-bold text-sm flex items-center justify-center">
              {step.number}
            </div>
            <div>
              <h3 className="font-semibold text-foreground">{step.title}</h3>
              <p className="text-sm text-muted-foreground mt-1">{step.description}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Upload CTA */}
      <div className="mt-10 pt-6 border-t border">
        <p className="text-sm text-muted-foreground">
          Already have an exported JSON?{' '}
          <Link href="/dashboard/templates/upload" className="text-primary font-semibold hover:underline">
            Upload it here
          </Link>
        </p>
      </div>
    </div>
  )
}
