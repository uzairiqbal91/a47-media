import Script from 'next/script'
import { AdClickCapture } from './AdClickCapture'

/**
 * ENG-2212 — OpenAI (ChatGPT Ads) Measurement Pixel. Like GA it loads on the live deployment only;
 * it keeps the ad click reference in its `__oppref` cookie. Conversions themselves are sent from
 * the server (`lib/analytics/openai-ads-server`), so the pixel fires no conversion events here.
 *
 * `AdClickCapture` renders everywhere, so a preview deployment can be tested end to end.
 */
export function OpenAiAdsPixel() {
  const pixelId = process.env.NEXT_PUBLIC_OPENAI_ADS_PIXEL_ID?.trim()
  const live = process.env.VERCEL_ENV === 'production' && Boolean(pixelId) && /^[\w-]{1,100}$/.test(pixelId ?? '')

  return (
    <>
      {live && (
        <Script id="openai-ads-pixel" strategy="afterInteractive">{`
(function (w, d, s, u) {
  if (w.oaiq) return;
  var q = (w.oaiq = function () { q.queue.push(arguments); });
  q.queue = [];
  var t = d.createElement(s); t.async = true; t.src = u;
  var f = d.getElementsByTagName(s)[0]; f.parentNode.insertBefore(t, f);
})(window, document, "script", "https://bzrcdn.openai.com/sdk/oaiq.min.js");
oaiq("init", { pixelId: ${JSON.stringify(pixelId)} });
`}</Script>
      )}
      <AdClickCapture />
    </>
  )
}
