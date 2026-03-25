import Link from "next/link";

export function MarketingFooter() {
  return (
    <footer className="bg-marketing-surface">
      <div className="px-5 py-10 sm:px-8 md:px-12 md:py-[60px] lg:px-24">
        {/* Three-column layout */}
        <div className="flex flex-col gap-10 md:flex-row md:gap-12 lg:gap-16">
          {/* Left column */}
          <div className="flex flex-1 flex-col gap-4">
            {/* Logo */}
            <div className="flex items-center gap-[7px] py-[8px]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/marketing/logos/a47-vector.svg" alt="A47" className="h-[21px] w-[55px]" />
              <span className="font-['Montserrat',sans-serif] text-[30px] font-semibold leading-[20px] tracking-[0.372px] text-marketing-navy">
                Media
              </span>
            </div>

            {/* Tagline */}
            <p className="font-['Montserrat',sans-serif] text-[14px] font-normal leading-normal tracking-[-0.3864px] text-black">
              Content, automation, and intelligence. Powered by AI.
            </p>

            {/* Social icons */}
            <div className="flex items-center gap-4">
              {/* Instagram */}
              <a
                href="https://www.instagram.com/a47news.ai/"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Instagram"
                className="rounded p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-red"
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <rect
                    x="2"
                    y="2"
                    width="20"
                    height="20"
                    rx="5"
                    stroke="#12122E"
                    strokeWidth="2"
                  />
                  <circle cx="12" cy="12" r="5" stroke="#12122E" strokeWidth="2" />
                  <circle cx="17.5" cy="6.5" r="1.5" fill="#12122E" />
                </svg>
              </a>

              {/* LinkedIn */}
              <a
                href="https://www.linkedin.com/company/a47-news-network/"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="LinkedIn"
                className="rounded p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-red"
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <rect
                    x="2"
                    y="2"
                    width="20"
                    height="20"
                    rx="3"
                    stroke="#12122E"
                    strokeWidth="2"
                  />
                  <path
                    d="M7 11V17M7 7.01L7.01 6.999M11 17V11M15 17V13.5C15 12.672 14.328 12 13.5 12C12.672 12 12 12.672 12 13.5"
                    stroke="#12122E"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </a>

              {/* WhatsApp */}
              <a
                href="https://wa.me/971568652225"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="WhatsApp"
                className="rounded p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-red"
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <path
                    d="M12 2C6.477 2 2 6.477 2 12C2 13.89 2.525 15.66 3.438 17.168L2.546 20.2C2.39 20.724 2.876 21.21 3.4 21.054L6.508 20.188C7.966 21.05 9.663 21.538 11.472 21.562L12 22C17.523 22 22 17.523 22 12C22 6.477 17.523 2 12 2Z"
                    stroke="#12122E"
                    strokeWidth="2"
                  />
                  <path
                    d="M8.5 10.5C8.5 10.5 9 12 10.5 13.5C12 15 13.5 15.5 13.5 15.5L15.5 13.5L17 15L15 17C13 17 9 15 7 13C5 11 7 7 7 7L9 5L10.5 6.5L8.5 10.5Z"
                    fill="#12122E"
                  />
                </svg>
              </a>
            </div>

            {/* Email */}
            <a
              href="mailto:ali@a47.ae"
              className="rounded font-['Montserrat',sans-serif] text-[16px] font-bold tracking-[-0.4416px] text-black underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-red"
            >
              ali@a47.ae
            </a>
          </div>

          {/* Middle column */}
          <div className="flex w-full gap-10 md:flex-1 md:gap-[63px]">
            {/* Solutions sub-column */}
            <div className="flex flex-col">
              <h4 className="mb-2 font-['Montserrat',sans-serif] text-[16px] font-bold text-black">
                Solutions
              </h4>
              <Link
                href="/solutions/media-publishing"
                className="font-['Montserrat',sans-serif] text-[14px] font-medium leading-[49px] tracking-[-0.3864px] text-black"
              >
                Media &amp; Publishing
              </Link>
              <Link
                href="/solutions/ecommerce-retail"
                className="font-['Montserrat',sans-serif] text-[14px] font-medium leading-[49px] tracking-[-0.3864px] text-black"
              >
                E-commerce &amp; Retail
              </Link>
              <Link
                href="/solutions/corporate-enterprise"
                className="font-['Montserrat',sans-serif] text-[14px] font-medium leading-[49px] tracking-[-0.3864px] text-black"
              >
                Corporate &amp; Enterprise
              </Link>
            </div>

            {/* Platform sub-column */}
            <div className="flex flex-col">
              <h4 className="mb-2 font-['Montserrat',sans-serif] text-[16px] font-bold text-black">
                Platform
              </h4>
              <Link
                href="/platform/content-video"
                className="font-['Montserrat',sans-serif] text-[14px] font-medium leading-[49px] tracking-[-0.3864px] text-black"
              >
                Content &amp; Video
              </Link>
              <Link
                href="/platform/social-branding"
                className="font-['Montserrat',sans-serif] text-[14px] font-medium leading-[49px] tracking-[-0.3864px] text-black"
              >
                Social &amp; Branding
              </Link>
            </div>
          </div>

          {/* Right column */}
          <div className="flex w-full flex-col md:w-auto md:shrink-0">
            <h4 className="mb-2 font-['Montserrat',sans-serif] text-[16px] font-bold text-black">
              Company
            </h4>
            <Link
              href="/about"
              className="font-['Montserrat',sans-serif] text-[14px] font-medium leading-[49px] tracking-[-0.3864px] text-black"
            >
              About
            </Link>
            <Link
              href="/contact"
              className="font-['Montserrat',sans-serif] text-[14px] font-medium leading-[49px] tracking-[-0.3864px] text-black"
            >
              Contact
            </Link>
            <Link
              href="/privacy-policy"
              className="font-['Montserrat',sans-serif] text-[14px] font-medium leading-[49px] tracking-[-0.3864px] text-black"
            >
              Privacy Policy
            </Link>
            <Link
              href="/terms-of-service"
              className="font-['Montserrat',sans-serif] text-[14px] font-medium leading-[49px] tracking-[-0.3864px] text-black"
            >
              Terms of Service
            </Link>
          </div>
        </div>

        {/* Bottom bar */}
        <div className="mt-10 border-t border-[rgba(149,151,166,0.4)] pt-6">
          <p className="font-['Montserrat',sans-serif] text-[12px] font-normal tracking-[-0.3312px] text-black">
            &copy; 2026 A47 Media
          </p>
        </div>
      </div>
    </footer>
  );
}
