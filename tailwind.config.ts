import type { Config } from 'tailwindcss'
import tailwindcssAnimate from 'tailwindcss-animate'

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
  				foreground: 'hsl(var(--primary-foreground))'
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
  				DEFAULT: 'hsl(var(--accent))',
  				foreground: 'hsl(var(--accent-foreground))'
  			},
  			destructive: {
  				DEFAULT: 'hsl(var(--destructive))',
  				foreground: 'hsl(var(--destructive-foreground))'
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
  			sm: 'calc(var(--radius) - 4px)'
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
  plugins: [tailwindcssAnimate],
}

export default config
