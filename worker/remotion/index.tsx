import { registerRoot, Composition } from 'remotion';
import React from 'react';
import { OverlayComposition } from './OverlayComposition.js';
import { TextCardComposition } from './TextCardComposition.js';
import { MasterComposition } from './MasterComposition.js';

const Root: React.FC = () => {
  return (
    <>
      <Composition
        id="OverlayComposition"
        component={OverlayComposition as unknown as React.FC<Record<string, unknown>>}
        durationInFrames={30 * 60}
        fps={30}
        width={720}
        height={1280}
        defaultProps={{
          videoSrc: '',
          overlays: [],
        }}
      />
      <Composition
        id="TextCardComposition"
        component={TextCardComposition as unknown as React.FC<Record<string, unknown>>}
        durationInFrames={30 * 60}
        fps={30}
        width={720}
        height={1280}
        defaultProps={{
          videoSrc: '',
          textCards: [],
        }}
      />
      <Composition
        id="MasterComposition"
        component={MasterComposition as unknown as React.FC<Record<string, unknown>>}
        durationInFrames={30 * 60}
        fps={30}
        width={720}
        height={1280}
        defaultProps={{
          videoSrc: '',
          elements: [],
        }}
      />
    </>
  );
};

registerRoot(Root);
