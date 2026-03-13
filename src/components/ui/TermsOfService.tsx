'use client'

import Link from 'next/link'

export default function TermsOfService() {
  return (
    <div className="min-h-screen bg-gray-50 font-sans text-gray-900">
      {/* Navbar */}
      <nav className="fixed top-0 left-0 right-0 z-50 bg-white/90 backdrop-blur-md shadow-sm py-3">
        <div className="container mx-auto px-4 md:px-6 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2">
            <div className="w-10 h-10 bg-[#FF3C51] rounded flex items-center justify-center text-white">
              <span className="font-bold text-lg">A47</span>
            </div>
            <span className="font-bold text-xl tracking-tight hidden sm:block">
              Media Workbench
            </span>
          </Link>
          <div className="flex items-center gap-6 text-sm font-semibold text-gray-500">
            <Link href="/privacy-policy" className="hover:text-[#FF3C51] transition-colors">
              Privacy Policy
            </Link>
            <Link href="/terms-of-service" className="text-[#FF3C51]">
              Terms of Service
            </Link>
            <Link href="/auth/sign-up" className="hover:text-[#FF3C51] transition-colors">
              Sign In
            </Link>
          </div>
        </div>
      </nav>

      {/* Content */}
      <main className="pt-32 pb-24 px-4">
        <div className="container mx-auto max-w-6xl">
          {/* Header */}
          <div className="mb-12">
            <p className="text-sm font-bold text-[#FF3C51] uppercase tracking-widest mb-3">
              Legal
            </p>
            <h1 className="text-4xl md:text-5xl font-bold leading-tight mb-4">
              Terms of Service
            </h1>
            <p className="text-gray-500 text-sm">Last updated: March 13, 2026</p>
          </div>

          {/* Intro */}
          <div className="space-y-4 text-gray-700 leading-relaxed mb-10">
            <p>
              We are <strong>A47</strong> (&ldquo;Company,&rdquo; &ldquo;we,&rdquo; &ldquo;us,&rdquo;
              &ldquo;our&rdquo;), a company based in Dubai, United Arab Emirates.
            </p>
            <p>
              We operate the website{' '}
              <a href="https://a47.news/" className="text-[#FF3C51] hover:underline">
                https://a47.news/
              </a>{' '}
              (the &ldquo;Site&rdquo;), as well as any other related products and services that
              refer or link to these legal terms (the &ldquo;Legal Terms&rdquo;) (collectively, the
              &ldquo;Services&rdquo;).
            </p>
            <p>
              You can contact us by email at{' '}
              <a href="mailto:andre@a47.ae" className="text-[#FF3C51] hover:underline">
                andre@a47.ae
              </a>{' '}
              or{' '}
              <a href="mailto:ali@a47.ae" className="text-[#FF3C51] hover:underline">
                ali@a47.ae
              </a>{' '}
              or by mail to A47, Dubai, United Arab Emirates.
            </p>
            <p>
              These Legal Terms constitute a legally binding agreement made between you, whether
              personally or on behalf of an entity (&ldquo;you&rdquo;), and A47, concerning your
              access to and use of the Services. You agree that by accessing the Services, you have
              read, understood, and agreed to be bound by all of these Legal Terms.{' '}
              <strong>
                IF YOU DO NOT AGREE WITH ALL OF THESE LEGAL TERMS, THEN YOU ARE EXPRESSLY
                PROHIBITED FROM USING THE SERVICES AND YOU MUST DISCONTINUE USE IMMEDIATELY.
              </strong>
            </p>
            <p>
              We reserve the right, in our sole discretion, to make changes or modifications to
              these Legal Terms from time to time. We will alert you about any changes by updating
              the &ldquo;Last updated&rdquo; date of these Legal Terms, and you waive any right to
              receive specific notice of each such change. It is your responsibility to periodically
              review these Legal Terms to stay informed of updates.
            </p>
            <p>
              The Services are intended for users who are at least 13 years of age. All users who
              are minors in the jurisdiction in which they reside (generally under the age of 18)
              must have the permission of, and be directly supervised by, their parent or guardian
              to use the Services.
            </p>
            <p className="text-sm text-gray-500 italic">
              We recommend that you print a copy of these Legal Terms for your records.
            </p>
          </div>

          {/* Sections */}
          <div className="space-y-10 text-gray-700 leading-relaxed">

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">1. Our Services</h2>
              <p>
                The information provided when using the Services is not intended for distribution
                to or use by any person or entity in any jurisdiction or country where such
                distribution or use would be contrary to law or regulation or which would subject
                us to any registration requirement within such jurisdiction or country. Those
                persons who choose to access the Services from other locations do so on their own
                initiative and are solely responsible for compliance with local laws.
              </p>
              <p className="mt-3">
                The Services are not tailored to comply with industry-specific regulations (HIPAA,
                FISMA, etc.), so if your interactions would be subjected to such laws, you may not
                use the Services. You may not use the Services in a way that would violate the
                Gramm-Leach-Bliley Act (GLBA). A47 has the right to add or remove features at any
                time to improve the user experience. Users have the right to unsubscribe or stop
                using the service.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">
                2. Intellectual Property Rights
              </h2>
              <h3 className="font-semibold text-gray-800 mb-2">Our intellectual property</h3>
              <p>
                We are the owner or the licensee of all intellectual property rights in our
                Services, including all source code, databases, functionality, software, website
                designs, audio, video, text, photographs, and graphics in the Services
                (collectively, the &ldquo;Content&rdquo;), as well as the trademarks, service
                marks, and logos contained therein (the &ldquo;Marks&rdquo;). Our Content and Marks
                are protected by copyright and trademark laws and treaties in the United States and
                around the world. The Content and Marks are provided in or through the Services
                &ldquo;AS IS&rdquo; for your personal, non-commercial use or internal business
                purpose only.
              </p>
              <h3 className="font-semibold text-gray-800 mt-5 mb-2">Your use of our Services</h3>
              <p>
                Subject to your compliance with these Legal Terms, we grant you a non-exclusive,
                non-transferable, revocable license to access the Services and download or print a
                copy of any portion of the Content to which you have properly gained access solely
                for your personal, non-commercial use or internal business purpose.
              </p>
              <p className="mt-3">
                Except as set out in this section, no part of the Services and no Content or Marks
                may be copied, reproduced, aggregated, republished, uploaded, posted, publicly
                displayed, encoded, translated, transmitted, distributed, sold, licensed, or
                otherwise exploited for any commercial purpose whatsoever, without our express
                prior written permission. Please address such requests to:{' '}
                <a href="mailto:andre@a47.ae" className="text-[#FF3C51] hover:underline">
                  andre@a47.ae
                </a>{' '}
                or{' '}
                <a href="mailto:ali@a47.ae" className="text-[#FF3C51] hover:underline">
                  ali@a47.ae
                </a>
                . Any breach of these Intellectual Property Rights will constitute a material
                breach of our Legal Terms and your right to use our Services will terminate
                immediately.
              </p>
              <h3 className="font-semibold text-gray-800 mt-5 mb-2">Your submissions</h3>
              <p>
                By directly sending us any question, comment, suggestion, idea, feedback, or other
                information about the Services (&ldquo;Submissions&rdquo;), you agree to assign to
                us all intellectual property rights in such Submission. You agree that we shall own
                this Submission and be entitled to its unrestricted use and dissemination for any
                lawful purpose, commercial or otherwise, without acknowledgment or compensation to
                you. You are solely responsible for your Submissions and you expressly agree to
                reimburse us for any and all losses that we may suffer because of your breach of
                this section, any third party&rsquo;s intellectual property rights, or applicable law.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">3. User Representations</h2>
              <p>By using the Services, you represent and warrant that:</p>
              <ul className="mt-3 space-y-2 list-none pl-0">
                {[
                  'All registration information you submit will be true, accurate, current, and complete.',
                  'You will maintain the accuracy of such information and promptly update such registration information as necessary.',
                  'You have the legal capacity and you agree to comply with these Legal Terms.',
                  'You are not under the age of 13.',
                  'You are not a minor in the jurisdiction in which you reside, or if a minor, you have received parental permission to use the Services.',
                  'You will not access the Services through automated or non-human means, whether through a bot, script or otherwise.',
                  'You will not use the Services for any illegal or unauthorized purpose.',
                  'Your use of the Services will not violate any applicable law or regulation.',
                ].map((item, i) => (
                  <li key={i} className="flex items-start gap-3">
                    <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-[#FF3C51] flex-shrink-0" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">4. User Registration</h2>
              <p>
                You may be required to register to use the Services. You agree to keep your
                password confidential and will be responsible for all use of your account and
                password. We reserve the right to remove, reclaim, or change a username you select
                if we determine, in our sole discretion, that such username is inappropriate,
                obscene, or otherwise objectionable.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">5. Purchases and Payment</h2>
              <p>
                We accept the following forms of payment: Visa, Mastercard, American Express, and
                PayPal. You agree to provide current, complete, and accurate purchase and account
                information for all purchases made via the Services. We may change prices at any
                time. All payments shall be in US dollars or the equivalent exchange rate. We
                reserve the right to refuse any order placed through the Services.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">6. Subscriptions</h2>
              <h3 className="font-semibold text-gray-800 mb-2">Billing and Renewal</h3>
              <p>
                Your subscription will continue and automatically renew unless canceled. You
                consent to our charging your payment method on a recurring basis without requiring
                your prior approval for each recurring charge, until such time as you cancel the
                applicable order.
              </p>
              <h3 className="font-semibold text-gray-800 mt-4 mb-2">Cancellation</h3>
              <p>
                All purchases are non-refundable unless required by law. Users living in the
                European Union have the right to cancel their Paid Account subscriptions and obtain
                a refund within 14 days of signing up, upgrading, or renewing by contacting our
                support channels. You can cancel your subscription at any time by logging into your
                account. Your cancellation will take effect at the end of the current paid term.
                If you have any questions, please email us at{' '}
                <a href="mailto:andre@a47.ae" className="text-[#FF3C51] hover:underline">
                  andre@a47.ae
                </a>{' '}
                or{' '}
                <a href="mailto:ali@a47.ae" className="text-[#FF3C51] hover:underline">
                  ali@a47.ae
                </a>
                .
              </p>
              <h3 className="font-semibold text-gray-800 mt-4 mb-2">Fee Changes</h3>
              <p>
                We may, from time to time, make changes to the subscription fee and will
                communicate any price changes to you in accordance with applicable law.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">7. Prohibited Activities</h2>
              <p>
                You may not access or use the Services for any purpose other than that for which
                we make the Services available. As a user of the Services, you agree not to:
              </p>
              <ul className="mt-3 space-y-2 list-none pl-0">
                {[
                  'Systematically retrieve data or other content from the Services to create or compile a collection, database, or directory without written permission from us.',
                  'Trick, defraud, or mislead us and other users, especially in any attempt to learn sensitive account information such as user passwords.',
                  'Circumvent, disable, or otherwise interfere with security-related features of the Services.',
                  'Disparage, tarnish, or otherwise harm, in our opinion, us and/or the Services.',
                  'Use any information obtained from the Services in order to harass, abuse, or harm another person.',
                  'Make improper use of our support services or submit false reports of abuse or misconduct.',
                  'Use the Services in a manner inconsistent with any applicable laws or regulations.',
                  'Engage in unauthorized framing of or linking to the Services.',
                  'Upload or transmit viruses, Trojan horses, or other material that interferes with any party\'s uninterrupted use and enjoyment of the Services.',
                  'Engage in any automated use of the system, such as using scripts to send comments or messages, or using data mining, robots, or similar data gathering tools.',
                  'Delete the copyright or other proprietary rights notice from any Content.',
                  'Attempt to impersonate another user or person or use the username of another user.',
                  'Interfere with, disrupt, or create an undue burden on the Services or the networks or services connected to the Services.',
                  'Attempt to bypass any measures of the Services designed to prevent or restrict access to the Services, or any portion of the Services.',
                  'Copy or adapt the Services\' software, including but not limited to Flash, PHP, HTML, JavaScript, or other code.',
                  'Use the Services as part of any effort to compete with us or otherwise use the Services and/or the Content for any revenue-generating endeavor or commercial enterprise.',
                  'Sell or otherwise transfer your profile.',
                  'Use the Services to advertise or offer to sell goods and services.',
                ].map((item, i) => (
                  <li key={i} className="flex items-start gap-3">
                    <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-[#FF3C51] flex-shrink-0" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">
                8. User Generated Contributions
              </h2>
              <p>The Services does not offer users the ability to submit or post content.</p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">9. Contribution License</h2>
              <p>
                You and the Services agree that we may access, store, process, and use any
                information and personal data that you provide following the terms of the Privacy
                Policy and your choices (including settings). By submitting suggestions or other
                feedback regarding the Services, you agree that we can use and share such feedback
                for any purpose without compensation to you.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">
                10. Third-Party Websites and Content
              </h2>
              <p>
                The Services may contain links to other websites (&ldquo;Third-Party
                Websites&rdquo;) as well as articles, photographs, text, graphics, pictures,
                designs, music, sound, video, information, applications, software, and other
                content belonging to or originating from third parties (&ldquo;Third-Party
                Content&rdquo;). Such Third-Party Websites and Third-Party Content are not
                investigated, monitored, or checked for accuracy, appropriateness, or completeness
                by us, and we are not responsible for any Third-Party Websites accessed through
                the Services.
              </p>
              <p className="mt-3">
                If you decide to leave the Services and access Third-Party Websites, you do so at
                your own risk, and these Legal Terms no longer govern. Any purchases you make
                through Third-Party Websites are exclusively between you and the applicable third
                party, and we take no responsibility whatsoever in relation to such purchases.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">11. Services Management</h2>
              <p>We reserve the right, but not the obligation, to:</p>
              <ul className="mt-3 space-y-2 list-none pl-0">
                {[
                  'Monitor the Services for violations of these Legal Terms.',
                  'Take appropriate legal action against anyone who, in our sole discretion, violates the law or these Legal Terms, including reporting such user to law enforcement authorities.',
                  'In our sole discretion, refuse, restrict access to, limit the availability of, or disable any of your Contributions or any portion thereof.',
                  'Remove from the Services or otherwise disable all files and content that are excessive in size or are in any way burdensome to our systems.',
                  'Otherwise manage the Services in a manner designed to protect our rights and property and to facilitate the proper functioning of the Services.',
                ].map((item, i) => (
                  <li key={i} className="flex items-start gap-3">
                    <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-[#FF3C51] flex-shrink-0" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">12. Privacy Policy</h2>
              <p>
                We care about data privacy and security. By using the Services, you agree to be
                bound by our{' '}
                <Link href="/privacy-policy" className="text-[#FF3C51] hover:underline">
                  Privacy Policy
                </Link>
                , which is incorporated into these Legal Terms. Please be advised the Services are
                hosted in the United States. If you access the Services from any other region of
                the world, through your continued use of the Services, you are transferring your
                data to the United States and you expressly consent to have your data transferred
                to and processed in the United States. We do not knowingly accept, request, or
                solicit information from children or knowingly market to children. In accordance
                with the U.S. Children&rsquo;s Online Privacy Protection Act, if we receive actual
                knowledge that anyone under the age of 13 has provided personal information to us
                without the requisite and verifiable parental consent, we will delete that
                information from the Services as quickly as is reasonably practical.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">13. Term and Termination</h2>
              <p>
                These Legal Terms shall remain in full force and effect while you use the Services.
                WITHOUT LIMITING ANY OTHER PROVISION OF THESE LEGAL TERMS, WE RESERVE THE RIGHT
                TO, IN OUR SOLE DISCRETION AND WITHOUT NOTICE OR LIABILITY, DENY ACCESS TO AND USE
                OF THE SERVICES (INCLUDING BLOCKING CERTAIN IP ADDRESSES), TO ANY PERSON FOR ANY
                REASON OR FOR NO REASON, INCLUDING WITHOUT LIMITATION FOR BREACH OF ANY
                REPRESENTATION, WARRANTY, OR COVENANT CONTAINED IN THESE LEGAL TERMS OR OF ANY
                APPLICABLE LAW OR REGULATION.
              </p>
              <p className="mt-3">
                If we terminate or suspend your account for any reason, you are prohibited from
                registering and creating a new account under your name, a fake or borrowed name,
                or the name of any third party, even if you may be acting on behalf of the third
                party. In addition to terminating or suspending your account, we reserve the right
                to take appropriate legal action, including without limitation pursuing civil,
                criminal, and injunctive redress.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">
                14. Modifications and Interruptions
              </h2>
              <p>
                We reserve the right to change, modify, or remove the contents of the Services at
                any time or for any reason at our sole discretion without notice. We cannot
                guarantee the Services will be available at all times. We may experience hardware,
                software, or other problems or need to perform maintenance related to the Services,
                resulting in interruptions, delays, or errors. You agree that we have no liability
                whatsoever for any loss, damage, or inconvenience caused by your inability to
                access or use the Services during any downtime or discontinuance of the Services.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">15. Governing Law</h2>
              <p>
                These Legal Terms and your use of the Services are governed by and construed in
                accordance with the laws of the United Arab Emirates applicable to agreements made
                and to be entirely performed within the United Arab Emirates, without regard to its
                conflict of law principles.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">16. Dispute Resolution</h2>
              <h3 className="font-semibold text-gray-800 mb-2">Informal Negotiations</h3>
              <p>
                To expedite resolution and control the cost of any dispute, controversy, or claim
                related to these Legal Terms, the Parties agree to first attempt to negotiate any
                Dispute informally for at least thirty (30) days before initiating arbitration.
                Such informal negotiations commence upon written notice from one Party to the
                other Party.
              </p>
              <h3 className="font-semibold text-gray-800 mt-4 mb-2">Binding Arbitration</h3>
              <p>
                If the Parties are unable to resolve a Dispute through informal negotiations, the
                Dispute will be finally and exclusively resolved by binding arbitration. YOU
                UNDERSTAND THAT WITHOUT THIS PROVISION, YOU WOULD HAVE THE RIGHT TO SUE IN COURT
                AND HAVE A JURY TRIAL. The arbitration shall be commenced and conducted under the
                Commercial Arbitration Rules of the American Arbitration Association
                (&ldquo;AAA&rdquo;). Except where otherwise required by the applicable AAA rules
                or applicable law, the arbitration will take place in Dubai, United Arab Emirates.
              </p>
              <h3 className="font-semibold text-gray-800 mt-4 mb-2">Restrictions</h3>
              <p>
                Any arbitration shall be limited to the Dispute between the Parties individually.
                To the full extent permitted by law, (a) no arbitration shall be joined with any
                other proceeding; (b) there is no right or authority for any Dispute to be
                arbitrated on a class-action basis; and (c) there is no right or authority for any
                Dispute to be brought in a purported representative capacity on behalf of the
                general public or any other persons.
              </p>
              <h3 className="font-semibold text-gray-800 mt-4 mb-2">
                Exceptions to Informal Negotiations and Arbitration
              </h3>
              <p>
                The Parties agree that the following Disputes are not subject to the above
                provisions: (a) any Disputes seeking to enforce or protect, or concerning the
                validity of, any of the intellectual property rights of a Party; (b) any Dispute
                related to, or arising from, allegations of theft, piracy, invasion of privacy, or
                unauthorized use; and (c) any claim for injunctive relief.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">17. Corrections</h2>
              <p>
                There may be information on the Services that contains typographical errors,
                inaccuracies, or omissions, including descriptions, pricing, availability, and
                various other information. We reserve the right to correct any errors, inaccuracies,
                or omissions and to change or update the information on the Services at any time,
                without prior notice.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">18. Disclaimer</h2>
              <p className="uppercase text-sm leading-relaxed">
                THE SERVICES ARE PROVIDED ON AN AS-IS AND AS-AVAILABLE BASIS. YOU AGREE THAT YOUR
                USE OF THE SERVICES WILL BE AT YOUR SOLE RISK. TO THE FULLEST EXTENT PERMITTED BY
                LAW, WE DISCLAIM ALL WARRANTIES, EXPRESS OR IMPLIED, IN CONNECTION WITH THE
                SERVICES AND YOUR USE THEREOF, INCLUDING, WITHOUT LIMITATION, THE IMPLIED
                WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, AND
                NON-INFRINGEMENT. WE MAKE NO WARRANTIES OR REPRESENTATIONS ABOUT THE ACCURACY OR
                COMPLETENESS OF THE SERVICES&rsquo; CONTENT AND WE WILL ASSUME NO LIABILITY OR
                RESPONSIBILITY FOR ANY ERRORS, MISTAKES, PERSONAL INJURY OR PROPERTY DAMAGE
                RESULTING FROM YOUR ACCESS TO AND USE OF THE SERVICES, ANY UNAUTHORIZED ACCESS TO
                OUR SECURE SERVERS, ANY INTERRUPTION OR CESSATION OF TRANSMISSION TO OR FROM THE
                SERVICES, OR ANY BUGS, VIRUSES, OR TROJAN HORSES WHICH MAY BE TRANSMITTED TO OR
                THROUGH THE SERVICES BY ANY THIRD PARTY.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">
                19. Limitations of Liability
              </h2>
              <p className="uppercase text-sm leading-relaxed">
                IN NO EVENT WILL WE OR OUR DIRECTORS, EMPLOYEES, OR AGENTS BE LIABLE TO YOU OR
                ANY THIRD PARTY FOR ANY DIRECT, INDIRECT, CONSEQUENTIAL, EXEMPLARY, INCIDENTAL,
                SPECIAL, OR PUNITIVE DAMAGES, INCLUDING LOST PROFIT, LOST REVENUE, LOSS OF DATA,
                OR OTHER DAMAGES ARISING FROM YOUR USE OF THE SERVICES, EVEN IF WE HAVE BEEN
                ADVISED OF THE POSSIBILITY OF SUCH DAMAGES. NOTWITHSTANDING ANYTHING TO THE
                CONTRARY CONTAINED HEREIN, OUR LIABILITY TO YOU FOR ANY CAUSE WHATSOEVER AND
                REGARDLESS OF THE FORM OF THE ACTION, WILL AT ALL TIMES BE LIMITED TO THE LESSER
                OF THE AMOUNT PAID, IF ANY, BY YOU TO US DURING THE THREE (3) MONTH PERIOD PRIOR
                TO ANY CAUSE OF ACTION ARISING OR $144.00 USD.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">20. Indemnification</h2>
              <p>
                You agree to defend, indemnify, and hold us harmless, including our subsidiaries,
                affiliates, and all of our respective officers, agents, partners, and employees,
                from and against any loss, damage, liability, claim, or demand, including
                reasonable attorneys&rsquo; fees and expenses, made by any third party due to or
                arising out of: (1) use of the Services; (2) breach of these Legal Terms; (3) any
                breach of your representations and warranties set forth in these Legal Terms; (4)
                your violation of the rights of a third party, including but not limited to
                intellectual property rights; or (5) any overt harmful act toward any other user
                of the Services with whom you connected via the Services.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">21. User Data</h2>
              <p>
                We will maintain certain data that you transmit to the Services for the purpose of
                managing the performance of the Services, as well as data relating to your use of
                the Services. Although we perform regular routine backups of data, you are solely
                responsible for all data that you transmit or that relates to any activity you
                have undertaken using the Services. You agree that we shall have no liability to
                you for any loss or corruption of any such data, and you hereby waive any right of
                action against us arising from any such loss or corruption of such data.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">
                22. Electronic Communications, Transactions, and Signatures
              </h2>
              <p>
                Visiting the Services, sending us emails, and completing online forms constitute
                electronic communications. You consent to receive electronic communications, and
                you agree that all agreements, notices, disclosures, and other communications we
                provide to you electronically satisfy any legal requirement that such communication
                be in writing. YOU HEREBY AGREE TO THE USE OF ELECTRONIC SIGNATURES, CONTRACTS,
                ORDERS, AND OTHER RECORDS, AND TO ELECTRONIC DELIVERY OF NOTICES, POLICIES, AND
                RECORDS OF TRANSACTIONS INITIATED OR COMPLETED BY US OR VIA THE SERVICES. You
                hereby waive any rights or requirements under any statutes, regulations, rules,
                ordinances, or other laws in any jurisdiction which require an original signature
                or delivery or retention of non-electronic records.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">
                23. California Users and Residents
              </h2>
              <p>
                If any complaint with us is not satisfactorily resolved, you can contact the
                Complaint Assistance Unit of the Division of Consumer Services of the California
                Department of Consumer Affairs in writing at 1625 North Market Blvd., Suite N 112,
                Sacramento, California 95834 or by telephone at (800) 952-5210 or (916) 445-1254.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">24. Miscellaneous</h2>
              <p>
                These Legal Terms and any policies or operating rules posted by us on the Services
                constitute the entire agreement and understanding between you and us. Our failure
                to exercise or enforce any right or provision of these Legal Terms shall not
                operate as a waiver of such right or provision. These Legal Terms operate to the
                fullest extent permissible by law. We may assign any or all of our rights and
                obligations to others at any time. If any provision or part of a provision of
                these Legal Terms is determined to be unlawful, void, or unenforceable, that
                provision is deemed severable from these Legal Terms and does not affect the
                validity and enforceability of any remaining provisions. There is no joint venture,
                partnership, employment or agency relationship created between you and us as a
                result of these Legal Terms or use of the Services.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">25. Contact Us</h2>
              <p>
                In order to resolve a complaint regarding the Services or to receive further
                information regarding use of the Services, please contact us at:
              </p>
              <div className="mt-4 p-5 bg-white border border-gray-200 rounded-xl inline-block">
                <p className="font-semibold text-gray-900">A47</p>
                <p className="text-gray-600 mt-1">Dubai</p>
                <p className="text-gray-600">United Arab Emirates</p>
                <a
                  href="mailto:andre@a47.ae"
                  className="text-[#FF3C51] hover:underline mt-2 block"
                >
                  andre@a47.ae
                </a>
                <a
                  href="mailto:ali@a47.ae"
                  className="text-[#FF3C51] hover:underline mt-1 block"
                >
                  ali@a47.ae
                </a>
              </div>
            </section>

          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="py-8 bg-black text-gray-500 text-xs">
        <div className="container mx-auto px-4 flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 bg-[#FF3C51] rounded flex items-center justify-center text-white text-[10px]">
              <span className="font-bold">A47</span>
            </div>
            <span className="font-bold text-white">Media Workbench</span>
          </div>
          <div className="flex items-center gap-6">
            <Link href="/privacy-policy" className="hover:text-white transition-colors">
              Privacy Policy
            </Link>
            <Link href="/terms-of-service" className="hover:text-white transition-colors">
              Terms of Service
            </Link>
          </div>
          <p>&copy; 2026 A47 Media Workbench. All rights reserved.</p>
        </div>
      </footer>
    </div>
  )
}