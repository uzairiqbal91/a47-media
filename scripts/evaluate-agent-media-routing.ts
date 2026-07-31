import { evaluateMediaRoutingCorpus } from '../src/lib/agent/routing/media-routing-evaluation'
import { MEDIA_ROUTING_CORPUS } from '../src/lib/agent/routing/media-routing-corpus'
import {
  MEDIA_ROUTES,
  evaluateMediaRoute,
  type MediaRoute,
  type MediaRoutingInput,
} from '../src/lib/agent/routing/media-routing-policy'

const args = process.argv.slice(2)

if (args.length === 0) {
  const report = evaluateMediaRoutingCorpus(MEDIA_ROUTING_CORPUS)
  console.log(JSON.stringify(report, null, 2))
  process.exitCode = report.failed === 0 ? 0 : 1
} else {
  const input = parseInput(args)
  console.log(JSON.stringify({ input, decision: evaluateMediaRoute(input) }, null, 2))
}

function parseInput(rawArgs: string[]): MediaRoutingInput {
  const value = (name: string) => {
    const index = rawArgs.indexOf(name)
    return index === -1 ? undefined : rawArgs[index + 1]
  }
  const has = (name: string) => rawArgs.includes(name)
  const route = value('--route')
  if (route && !MEDIA_ROUTES.includes(route as MediaRoute)) {
    throw new Error(`--route must be one of: ${MEDIA_ROUTES.join(', ')}`)
  }
  const slides = value('--slides')

  return {
    subject: value('--subject') ?? '',
    ...(route ? { explicitRoute: route as MediaRoute } : {}),
    ...(slides ? { targetSlides: Number(slides) } : {}),
    writtenContentRequested: has('--text'),
    videoScriptRequested: has('--video-script'),
    multiSlideRequested: has('--carousel'),
    singleGraphicRequested: has('--image'),
    audioRequested: has('--audio'),
    actualVideoRequested: has('--video'),
    hasReferenceImage: has('--reference-image'),
    allowTextDefault: has('--allow-text-default'),
  }
}
