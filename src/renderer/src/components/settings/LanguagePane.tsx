import { Toggle } from "../common/Toggle";
import { SelectMenu } from "../common/SelectMenu";
import { useI18n } from "../useI18n";
import { APP_LOCALES, type AppLocale } from "../../../../shared/i18n";
import { LANGUAGE_NATIVE_NAMES } from "./settingsHelpers";
import { useChatPreferences } from "../ChatPreferencesProvider";

/** Interface language and spelling preferences. */
export default function LanguagePane(): React.JSX.Element {
  const { t, locale, setLocale } = useI18n();
  const {
    spellcheckEnabled,
    setSpellcheckEnabled,
    spellcheckUseSystemLanguages,
    setSpellcheckUseSystemLanguages,
    spellcheckLanguages,
    setSpellcheckLanguages,
    availableSpellcheckLanguages,
    systemSpellcheckLanguages,
  } = useChatPreferences();
  const hasSpellcheckDictionaries = availableSpellcheckLanguages.length > 0;

  const toggleLanguage = (language: string): void => {
    if (spellcheckLanguages.includes(language)) {
      if (spellcheckLanguages.length === 1) return;
      setSpellcheckLanguages(
        spellcheckLanguages.filter((item) => item !== language),
      );
    } else {
      setSpellcheckLanguages([...spellcheckLanguages, language]);
    }
  };

  return (
    <div className="settings-modal-pane">
      <div className="settings-group settings-language-group">
        <div className="settings-row">
          <div className="settings-row-text">
            <div className="settings-row-label">
              {t("settings.language.label")}
            </div>
            <div className="settings-row-hint">
              <bdi>{t("settings.language.hint")}</bdi>
            </div>
          </div>
          <div className="settings-row-control">
            <SelectMenu
              value={locale}
              label={`${t("settings.language.label")} (${LANGUAGE_NATIVE_NAMES[locale]})`}
              options={APP_LOCALES.map((item) => ({
                value: item,
                label: LANGUAGE_NATIVE_NAMES[item],
              }))}
              onSelect={(value) => setLocale(value as AppLocale)}
            />
          </div>
        </div>

        <div className="settings-row">
          <div className="settings-row-text">
            <div className="settings-row-label">
              {t("settings.spellcheck.enable")}
            </div>
            <div className="settings-row-hint">
              <bdi>{t("settings.spellcheck.enableHint")}</bdi>
            </div>
          </div>
          <div className="settings-row-control">
            <Toggle
              checked={spellcheckEnabled}
              label={t("settings.spellcheck.enable")}
              onCheckedChange={setSpellcheckEnabled}
            />
          </div>
        </div>

        {spellcheckEnabled && (
          <div className="settings-row">
            <div className="settings-row-text">
              <div className="settings-row-label">
                {t("settings.spellcheck.useSystem")}
              </div>
              <div className="settings-row-hint">
                <bdi>{t("settings.spellcheck.useSystemHint")}</bdi>
                {spellcheckUseSystemLanguages &&
                  systemSpellcheckLanguages.length > 0 && (
                    <span className="settings-spellcheck-system">
                      <bdi dir="ltr">
                        {systemSpellcheckLanguages.join(", ")}
                      </bdi>
                    </span>
                  )}
              </div>
            </div>
            <div className="settings-row-control">
              <Toggle
                checked={spellcheckUseSystemLanguages}
                label={t("settings.spellcheck.useSystem")}
                onCheckedChange={setSpellcheckUseSystemLanguages}
              />
            </div>
          </div>
        )}

        {spellcheckEnabled && !spellcheckUseSystemLanguages && (
          <div className="settings-row">
            <div
              className="settings-row-text settings-spellcheck-dictionaries"
              role="group"
              aria-label={t("settings.spellcheck.chooseLanguages")}
            >
              <div className="settings-row-label">
                {t("settings.spellcheck.chooseLanguages")}
              </div>
              <div className="settings-row-hint">
                <bdi>
                  {hasSpellcheckDictionaries
                    ? t("settings.spellcheck.chooseLanguagesHint")
                    : t("settings.spellcheck.unavailable")}
                </bdi>
              </div>
              {hasSpellcheckDictionaries && (
                <div className="settings-spellcheck-languages">
                  {availableSpellcheckLanguages.map((language) => {
                    const selected = spellcheckLanguages.includes(language);
                    return (
                      <label key={language}>
                        <input
                          type="checkbox"
                          checked={selected}
                          disabled={
                            selected && spellcheckLanguages.length === 1
                          }
                          onChange={() => toggleLanguage(language)}
                        />
                        <bdi dir="ltr">{language}</bdi>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
