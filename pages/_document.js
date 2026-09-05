import Document, { Head, Main, NextScript, Html } from "next/document";
import Script from "next/script";
import React from "react";
import { HYPELAB_API_URL, HYPELAB_PROPERTY_SLUG } from "../constants/hypelab";

const LANGUAGES = ["en", "zh"];

// HypeLab's initialize() takes "production" or "development"; the value below was
// the literal string "<environment>", copied verbatim out of the vendor's setup
// snippet and never substituted, so every page view has been initialising the ad
// SDK with an environment name that does not exist.
//
// Derived from NODE_ENV rather than hardcoded, so `next dev` reports development
// and `next build` reports production. NODE_ENV is read here at build time --
// _document renders during the static export, not in the browser -- and the
// result is baked into the inline snippet below.
const HYPELAB_ENVIRONMENT = process.env.NODE_ENV === "production" ? "production" : "development";

// presetTheme is serialised with Function.prototype.toString() and inlined into
// the HTML of every page (see themeScript below), so its body is kept free of
// comments -- anything written inside it is shipped to every visitor as script
// text. The rationale therefore lives out here:
//
// The storage read is wrapped in try/catch because localStorage access throws,
// rather than returning null, when the browser has storage disabled ("block all
// cookies" in Chrome, some Safari privacy modes). This runs as a blocking inline
// script during initial HTML parse, so an exception surfaced as a console error
// on first paint for those users. Falling back to the light theme is the correct
// behaviour when the stored preference cannot be read at all.
function presetTheme() {
  let dark = false;

  try {
    dark = localStorage.getItem("theme") === "dark";
  } catch {
    dark = false;
  }

  if (dark) {
    document.body.classList.add("dark");
  }
}

const themeScript = `(() => { ${presetTheme.toString()}; presetTheme() })()`;

class MyDocument extends Document {
  render() {
    const pathPrefix = this.props.__NEXT_DATA__.page.split("/")[1];
    const lang = LANGUAGES.indexOf(pathPrefix) !== -1 ? pathPrefix : LANGUAGES[0];

    return (
      <Html lang={lang}>
        <Head />
        <body>
          <script dangerouslySetInnerHTML={{ __html: themeScript }} />
          <Script
            id="hypelab"
            strategy="afterInteractive"
            dangerouslySetInnerHTML={{
              __html: `!(function (h, y, p, e, l, a, b) {
                ((l = document.createElement(h)).async = !0),
                  (l.src = y),
                  (l.onload = function () {
                    (a = { URL: p, propertySlug: e, environment: '${HYPELAB_ENVIRONMENT}' }), HypeLab.initialize(a);
                  }),
                  (b = document.getElementsByTagName(h)[0]).parentNode.insertBefore(l, b);
              })('script', 'https://api.hypelab.com/v1/scripts/hp-sdk.js?v=0', '${HYPELAB_API_URL}', '${HYPELAB_PROPERTY_SLUG}');`,
            }}
          />
          <Main />
          <NextScript />
        </body>
      </Html>
    );
  }
}

export default MyDocument;
