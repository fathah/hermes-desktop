# Desktop localization

The desktop registers supported interface languages in shared i18n and uses English fallback when a translation is unavailable.

## Empty translation values

The renderer preserves intentionally empty strings, including provider badges that should stay hidden. Missing keys still fall back to English.

The bundled translation resources initialize synchronously so they are available at startup.

## Korean locale

Korean is selectable as 한국어. Its shared resources cover onboarding, chat, settings and the other current interface namespaces.

[[src/shared/i18n/config.ts#APP_LOCALES]] declares supported locale codes. [[src/shared/i18n/index.ts#resources]] registers their translation resources, and [[src/renderer/src/components/settings/settingsHelpers.ts#LANGUAGE_NATIVE_NAMES]] supplies native names for the language picker.

### Desktop compatibility notices

When the connected Agent requires a newer desktop interface, the About pane's status and update guidance use Korean under the Korean locale. The shared i18n test checks those strings alongside Korean onboarding and resource registration.

## Traditional Chinese locale

The 繁體中文（台灣） option uses `zh-TW` for onboarding, bot groups and configuration health messages. The shared i18n test checks translated labels, interpolated error counts and an intentionally empty provider badge.
