import { Composition } from 'remotion'
import { SixAgentPipeline } from './Pipeline'

export const RemotionRoot = () => {
  return (
    <Composition
      id="SixAgentPipeline"
      component={SixAgentPipeline}
      durationInFrames={216}
      fps={30}
      width={1600}
      height={540}
    />
  )
}
