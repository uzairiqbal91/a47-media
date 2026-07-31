import { evaluateVideoRoutingCorpus } from '../src/lib/agent/routing/evaluation'
import { VIDEO_ROUTING_CORPUS } from '../src/lib/agent/routing/video-routing-corpus'

const report = evaluateVideoRoutingCorpus(VIDEO_ROUTING_CORPUS)

process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)

if (report.failed > 0) {
  process.exitCode = 1
}

