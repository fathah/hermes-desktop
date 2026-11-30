# Desktop localization

The desktop registers supported interface languages in shared i18n and uses English fallback when a translation is unavailable.

## Korean locale

Korean is selectable as 한국어. Its shared resources cover onboarding, chat, settings and the other current interface namespaces.

[[src/shared/i18n/config.ts#APP_LOCALES]] declares supported locale codes. [[src/shared/i18n/index.ts#resources]] registers their translation resources, and [[src/renderer/src/components/settings/settingsHelpers.ts#LANGUAGE_NATIVE_NAMES]] supplies native names for the language picker.

### Desktop compatibility notices

When the connected Agent requires a newer desktop interface, the About pane's status and update guidance use Korean under the Korean locale. The shared i18n test checks those strings alongside Korean onboarding and resource registration.
