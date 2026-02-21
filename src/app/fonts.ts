import { Saira_Semi_Condensed, Montserrat } from 'next/font/google'

export const sairaSemiCondensed = Saira_Semi_Condensed({
  subsets: ['latin'],
  weight: ['400', '600', '700', '800'],
  display: 'swap',
  variable: '--font-saira-sc',
})

export const montserrat = Montserrat({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-montserrat',
})
