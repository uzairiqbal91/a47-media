import type { Config } from 'tailwindcss'
import tailwindcssAnimate from 'tailwindcss-animate'
import plugin from 'tailwindcss/plugin'

const config: Config = {
    darkMode: ['class'],
    content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
  	extend: {
  		colors: {
  			background: 'hsl(var(--background))',
  			foreground: 'hsl(var(--foreground))',
  			card: {
  				DEFAULT: 'hsl(var(--card))',
  				foreground: 'hsl(var(--card-foreground))'
  			},
  			popover: {
  				DEFAULT: 'hsl(var(--popover))',
  				foreground: 'hsl(var(--popover-foreground))'
  			},
  			primary: {
  				DEFAULT: 'hsl(var(--primary))',
  				foreground: 'hsl(var(--primary-foreground))',
  				// A47 New Direction: action/primary (Generate, Create, Create variation)
  				dark: 'hsl(var(--primary-dark))'
  			},
  			secondary: {
  				DEFAULT: 'hsl(var(--secondary))',
  				foreground: 'hsl(var(--secondary-foreground))'
  			},
  			muted: {
  				DEFAULT: 'hsl(var(--muted))',
  				foreground: 'hsl(var(--muted-foreground))'
  			},
  			accent: {
  				// Companion alpha (A47 wash is 8% rust). The fallback `,1` has no space on purpose:
  				// with a space Tailwind 3.4 can't parse the colour and drops `/NN` modifiers.
  				// Every existing and Live use renders exactly as before.
  				DEFAULT: 'hsl(var(--accent) / var(--accent-alpha,1))',
  				foreground: 'hsl(var(--accent-foreground))'
  			},
			// D7 status colours (tokens/a47.tokens.json). On the charcoal stage use the `stage-*` twins.
  			destructive: {
  				DEFAULT: 'hsl(var(--destructive))',
  				foreground: 'hsl(var(--destructive-foreground))'
  			},
			success: 'hsl(var(--success))',
			warning: 'hsl(var(--warning))',
			// Categorical chart colours (tokens/a47.tokens.json › semantic.chart). Charts only.
			chart: {
				'1': 'hsl(var(--chart-1))',
				'2': 'hsl(var(--chart-2))',
				'3': 'hsl(var(--chart-3))',
				'4': 'hsl(var(--chart-4))',
				'5': 'hsl(var(--chart-5))',
				'6': 'hsl(var(--chart-6))',
				other: 'hsl(var(--chart-other))',
			},
  			border: 'hsl(var(--border))',
  			input: 'hsl(var(--input))',
  			ring: 'hsl(var(--ring))',
  			sidebar: {
  				DEFAULT: 'hsl(var(--sidebar-background))',
  				foreground: 'hsl(var(--sidebar-foreground))',
  				primary: 'hsl(var(--sidebar-primary))',
  				accent: 'hsl(var(--sidebar-accent))',
  				border: 'hsl(var(--sidebar-border))',
  				ring: 'hsl(var(--sidebar-ring))'
  			},
  			// A47 New Direction: the dark stage (docs: 04_Design/handoff/studio-new-direction in Fish's folder)
  			stage: {
  				DEFAULT: 'hsl(var(--stage))',
  				deep: 'hsl(var(--stage-deep))',
  				card: 'hsl(var(--stage-card))',
  				control: 'hsl(var(--stage-control) / var(--stage-control-alpha,1))',
  				input: 'hsl(var(--stage-input) / var(--stage-input-alpha,1))',
  				border: 'hsl(var(--stage-border) / var(--stage-border-alpha,1))',
  				accent: 'hsl(var(--stage-accent))',
  				foreground: 'hsl(var(--stage-foreground))',
				muted: 'hsl(var(--stage-muted) / var(--stage-muted-alpha,1))',
				destructive: 'hsl(var(--stage-destructive))',
				success: 'hsl(var(--stage-success))',
				warning: 'hsl(var(--stage-warning))'
  			},
  			overlay: 'hsl(var(--overlay) / var(--overlay-alpha,0.6))',
  			placeholder: 'hsl(var(--placeholder))',
  			marketing: {
  				red: 'var(--marketing-red)',
  				navy: 'var(--marketing-navy)',
  				bg: 'var(--marketing-bg)',
  				surface: 'var(--marketing-surface)',
  				'surface-light': 'var(--marketing-surface-light)',
  				'text-secondary': 'var(--marketing-text-secondary)',
  				'text-tertiary': 'var(--marketing-text-tertiary)',
  				border: 'var(--marketing-border)',
  			},
  			editorial: {
  				bg: 'var(--editorial-bg)',
  				ink: 'var(--editorial-ink)',
  				muted: 'var(--editorial-muted)',
  				rule: 'var(--editorial-rule)',
  				rust: 'var(--editorial-rust)',
  				'rust-hover': 'var(--editorial-rust-hover)',
  				teal: 'var(--editorial-teal)',
  				callout: 'var(--editorial-callout)',
  			},
			/* Legacy brand family — repointed to the aliased CSS vars (now editorial).
			 * Do NOT use `a47-*` classes in new code; use the design tokens and component contract.
			 */
  			a47: {
  				red: 'var(--a47-red)',
  				'red-hover': 'var(--a47-red-hover)',
  				navy: 'var(--a47-navy)',
  				'navy-light': 'var(--a47-navy-light)',
  				'navy-dark': 'var(--a47-navy-dark)',
  				white: 'var(--a47-white)',
  				gray: 'var(--a47-gray)',
  				green: 'var(--a47-green)',
  				purple: 'var(--a47-purple)',
  				yellow: 'var(--a47-yellow)'
  			},
  		},
  		fontFamily: {
  			// A47 New Direction: font/heading (Inter in Live, Fraunces in A47)
  			heading: ['var(--font-heading)'],
  			sans: [
  				'var(--font-inter)',
  				'system-ui',
  				'sans-serif'
  			],
  			display: [
                'var(--font-newsreader)',
  				'Georgia',
  				'"Times New Roman"',
  				'serif'
  			],
  			'editorial-serif': [
                'var(--font-newsreader)',
  				'Georgia',
  				'"Times New Roman"',
  				'serif',
  			],
  			'editorial-sans': [
  				'var(--font-inter)',
  				'system-ui',
  				'sans-serif',
  			],
  		},
  		borderRadius: {
  			lg: 'var(--radius)',
  			md: 'calc(var(--radius) - 2px)',
  			sm: 'calc(var(--radius) - 4px)',
  			// A47 New Direction: radius/card, radius/control, radius/pill
  			card: 'var(--radius)',
  			control: 'var(--radius-control)',
  			pill: 'var(--radius-pill)'
  		},
  		boxShadow: {
  			// A47 New Direction: shadow/overlay (preview dialog)
			overlay: 'var(--shadow-overlay)'
		},
		// D8 motion (tokens/a47.tokens.json): duration-fast/base/slow, ease-motion-out / ease-motion-in-out.
		// Named `motion-*` so Tailwind's own ease-out / ease-in-out keep their values.
		transitionDuration: {
			fast: 'var(--motion-fast)',
			base: 'var(--motion-base)',
			slow: 'var(--motion-slow)'
		},
		transitionTimingFunction: {
			'motion-out': 'var(--ease-out)',
			'motion-in-out': 'var(--ease-in-out)'
  		},
  		animation: {
  			float: 'float 6s ease-in-out infinite',
  			'float-subtle': 'float-subtle 5s ease-in-out infinite',
  			'pulse-soft': 'pulse-soft 4s ease-in-out infinite',
  			reveal: 'reveal 0.8s cubic-bezier(0, 0, 0.2, 1) forwards',
  			'premium-reveal': 'premium-reveal 1.2s cubic-bezier(0.16, 1, 0.3, 1) forwards',
  			scan: 'scan 3s ease-in-out infinite',
  			shimmer: 'shimmer 2s linear infinite',
  			'accordion-down': 'accordion-down 0.2s ease-out',
  			'accordion-up': 'accordion-up 0.2s ease-out',
  			ticker: 'ticker 20s linear infinite'
  		},
  		keyframes: {
  			float: {
  				'0%, 100%': {
  					transform: 'translateY(0px)'
  				},
  				'50%': {
  					transform: 'translateY(-20px)'
  				}
  			},
  			'float-subtle': {
  				'0%, 100%': {
  					transform: 'translateY(0)'
  				},
  				'50%': {
  					transform: 'translateY(-4px)'
  				}
  			},
  			'pulse-soft': {
  				'0%, 100%': {
  					opacity: '0.4'
  				},
  				'50%': {
  					opacity: '0.7'
  				}
  			},
  			reveal: {
  				'0%': {
  					opacity: '0',
  					transform: 'translateY(20px)'
  				},
  				'100%': {
  					opacity: '1',
  					transform: 'translateY(0)'
  				}
  			},
  			'premium-reveal': {
  				'0%': {
  					opacity: '0',
  					transform: 'translateY(15px) scale(0.98)',
  					filter: 'blur(10px)'
  				},
  				'100%': {
  					opacity: '1',
  					transform: 'translateY(0) scale(1)',
  					filter: 'blur(0)'
  				}
  			},
  			scan: {
  				'0%, 100%': {
  					top: '0%'
  				},
  				'50%': {
  					top: '100%'
  				}
  			},
  			shimmer: {
  				'0%': {
  					backgroundPosition: '-200% 0'
  				},
  				'100%': {
  					backgroundPosition: '200% 0'
  				}
  			},
  			'accordion-down': {
  				from: {
  					height: '0'
  				},
  				to: {
  					height: 'var(--radix-accordion-content-height)'
  				}
  			},
  			'accordion-up': {
  				from: {
  					height: 'var(--radix-accordion-content-height)'
  				},
  				to: {
  					height: '0'
  				}
  			},
  			ticker: {
  				'0%': {
  					transform: 'translateX(0)'
  				},
  				'100%': {
  					transform: 'translateX(-50%)'
  				}
  			}
  		},
  		backdropBlur: {
  			xs: '2px'
  		},
  		letterSpacing: {
  			micro: '0.025em',
  			'ultra-wide': '0.2em',
  			extreme: '0.3em'
  		}
  	}
  },
  plugins: [
    tailwindcssAnimate,
    // A47 New Direction: hover on fine pointers only (touch taps never leave a stuck hover)
    plugin(({ addVariant }) => {
      addVariant('hover-fine', '@media (hover: hover) and (pointer: fine) { &:hover }')
    }),
  ],
}

export default config
