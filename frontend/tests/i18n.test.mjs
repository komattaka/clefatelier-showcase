import test from "node:test";
import assert from "node:assert/strict";
import {
  LOCALE_OPTIONS,
  LOCALE_STORAGE_KEY,
  TRANSLATIONS,
  formatI18nTemplate,
  resolveInitialLocale,
  validateTranslationsDict,
} from "../lib/i18n.ts";

test("AR5-16 validateTranslationsDict verifies 100% key parity across ja/en/de with zero legacy jargon", () => {
  assert.equal(LOCALE_STORAGE_KEY, "clefatelier-locale");
  assert.deepEqual(
    LOCALE_OPTIONS.map((o) => o.id),
    ["ja", "en", "de"]
  );

  const validation = validateTranslationsDict(TRANSLATIONS);
  assert.equal(validation.ok, true, `i18n dictionary validation failed: ${validation.errors.join("; ")}`);
  assert.equal(validation.errors.length, 0);
  assert.equal(
    formatI18nTemplate("Capo {capo}: {openPct}%", { capo: 2, openPct: 68 }),
    "Capo 2: 68%"
  );
});

test("AR5-16 resolveInitialLocale honors explicit stored locale, falls back to navigator language, and defaults safely", () => {
  assert.equal(resolveInitialLocale("de", "ja-JP"), "de");
  assert.equal(resolveInitialLocale("en", "de-DE"), "en");
  assert.equal(resolveInitialLocale("ja", "en-US"), "ja");

  assert.equal(resolveInitialLocale(null, "de-AT"), "de");
  assert.equal(resolveInitialLocale("", "en-GB"), "en");
  assert.equal(resolveInitialLocale("fr", "ja-JP"), "ja");
  assert.equal(resolveInitialLocale(null, "fr-FR"), "ja");
  assert.equal(resolveInitialLocale(undefined, undefined), "ja");
});
