import {
  ROUTING_CORPUS_SCHEMA_VERSION,
  type VideoRoutingCorpus,
} from './evaluation'
import { VIDEO_ROUTING_POLICY_VERSION } from './video-routing-policy'

export const VIDEO_ROUTING_CORPUS: VideoRoutingCorpus = {
  schemaVersion: ROUTING_CORPUS_SCHEMA_VERSION,
  policyVersion: VIDEO_ROUTING_POLICY_VERSION,
  cases: [
    {
      id: 'paper-explainer-enabled',
      description: 'An enabled paper source routes to the planned paper explainer.',
      input: {
        subject: 'Explain the findings in this uploaded research paper.',
        sourceKind: 'paper',
        paperExplainerEnabled: true,
      },
      expected: {
        acceptableRoutes: ['paper_explainer'],
        clarificationRequired: false,
        requiredReasonCodes: ['paper_source_detected'],
      },
    },
    {
      id: 'paper-explainer-missing-source',
      description: 'An explicit paper explainer without a paper asks for the source.',
      input: {
        subject: 'Make a paper explainer.',
        sourceKind: 'none',
        explicitRoute: 'paper_explainer',
        paperExplainerEnabled: true,
      },
      expected: {
        acceptableRoutes: [],
        clarificationRequired: true,
        requiredReasonCodes: ['missing_paper_source'],
      },
    },
    {
      id: 'explicit-avatar',
      description: 'A short explicit presenter request routes to avatar.',
      input: {
        subject: 'Have our presenter deliver this update.',
        sourceKind: 'article',
        explicitRoute: 'avatar',
        presenterRequested: true,
        scriptCharacterCount: 500,
      },
      expected: {
        acceptableRoutes: ['avatar'],
        clarificationRequired: false,
        requiredReasonCodes: ['explicit_route_requested'],
      },
    },
    {
      id: 'configured-presenter-short-script',
      description: 'A configured presenter and short script may use the avatar route.',
      input: {
        subject: 'Deliver this short newsroom update.',
        sourceKind: 'article',
        presenterConfigured: true,
        scriptCharacterCount: 650,
      },
      expected: {
        acceptableRoutes: ['avatar'],
        clarificationRequired: false,
        requiredReasonCodes: ['presenter_configured', 'avatar_script_within_limit'],
      },
    },
    {
      id: 'short-scene',
      description: 'A short non-presenter video uses a single scene.',
      input: {
        subject: 'Create a quick atmospheric clip for this headline.',
        sourceKind: 'article',
        durationSeconds: 8,
      },
      expected: {
        acceptableRoutes: ['single_scene'],
        clarificationRequired: false,
        requiredReasonCodes: ['short_duration_requested'],
      },
    },
    {
      id: 'reference-image-scene',
      description: 'A short reference-guided request remains scene based.',
      input: {
        subject: 'Animate this supplied key visual.',
        sourceKind: 'image',
        durationSeconds: 6,
        hasReferenceImage: true,
      },
      expected: {
        acceptableRoutes: ['single_scene'],
        clarificationRequired: false,
        requiredReasonCodes: ['reference_image_supplied'],
      },
    },
    {
      id: 'long-storyboard',
      description: 'A long request creates a reviewable storyboard.',
      input: {
        subject: 'Create a detailed two-minute explainer with several visual beats.',
        sourceKind: 'article',
        durationSeconds: 120,
        scriptCharacterCount: 1800,
      },
      expected: {
        acceptableRoutes: ['multi_scene_storyboard'],
        clarificationRequired: false,
        requiredReasonCodes: ['long_or_multiscene_request'],
      },
    },
    {
      id: 'missing-subject',
      description: 'A request without a usable subject asks for clarification.',
      input: {
        subject: '   ',
        sourceKind: 'none',
      },
      expected: {
        acceptableRoutes: [],
        clarificationRequired: true,
        requiredReasonCodes: ['missing_subject'],
      },
    },
  ],
}

