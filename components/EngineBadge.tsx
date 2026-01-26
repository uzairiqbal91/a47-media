import React, { useState } from 'react';

export const EngineBadge = () => {
    const [isHovered, setIsHovered] = useState(false);

    return (
        <a
            href="https://a47news.ai"
            target="_blank"
            rel="noopener noreferrer"
            className="fixed bottom-9 right-8 z-50 group cursor-none"
            onMouseEnter={() => setIsHovered(true)}
            onMouseLeave={() => setIsHovered(false)}
        >
            <div className={`
        flex items-center
        bg-white/60 backdrop-blur-3xl border border-white/40
        rounded-full shadow-2xl shadow-black/10
        transition-all duration-1000 ease-[cubic-bezier(0.25,1,0.5,1)] overflow-hidden
        h-20
        ${isHovered ? 'w-auto pr-10' : 'w-20'}
      `}>
                {/* Logo Container - Perfectly Centered in Idle State */}
                <div className="w-20 h-20 flex items-center justify-center shrink-0 relative z-10">
                    <img
                        src="/assets/a47news.png"
                        alt="A47 News"
                        className="w-9 h-9 object-contain opacity-90 group-hover:opacity-100 transition-opacity"
                    />
                </div>

                {/* Text Content */}
                <div className={`
             flex flex-col whitespace-nowrap overflow-hidden transition-all duration-1000 ease-[cubic-bezier(0.25,1,0.5,1)]
             ${isHovered ? 'w-auto opacity-100 ml-0 translate-x-0' : 'w-0 opacity-0 -ml-4 -translate-x-4'}
        `}>
                    <div className="flex flex-col leading-none gap-0.5">
                        <span className="text-[9px] font-bold text-neutral-500 uppercase tracking-widest">
                            Live Production
                        </span>
                        <span className="text-sm font-bold text-neutral-900 tracking-tight -ml-[1px]">
                            View Newsroom
                        </span>
                    </div>
                </div>
            </div>
        </a>
    );
};
