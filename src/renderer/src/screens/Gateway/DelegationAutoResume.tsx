import { useEffect, useState } from "react";
import { Toggle } from "../../components/common/Toggle";
import { useI18n } from "../../components/useI18n";
import { useProfileEditorTarget } from "../../hooks/useProfileEditorTarget";

export function DelegationAutoResume({
  connectionId,
  profile,
}: {
  connectionId?: string;
  profile?: string;
}): React.JSX.Element | null {
  const { t } = useI18n();
  const { target, isCurrent } = useProfileEditorTarget(profile, connectionId);
  const [enabled, setEnabled] = useState<boolean>();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setEnabled(undefined);
    setSaving(false);
    setFailed(false);
    if (!target) return;
    void window.hermesAPI
      .delegationAutoResume(target)
      .then((value) => {
        if (isCurrent(target)) setEnabled(value);
      })
      .catch(() => {
        if (isCurrent(target)) setFailed(true);
      });
  }, [target, isCurrent]);

  async function save(next: boolean): Promise<void> {
    if (!target || !isCurrent(target) || saving) return;
    setSaving(true);
    setFailed(false);
    try {
      const value = await window.hermesAPI.delegationAutoResume(target, next);
      if (isCurrent(target)) setEnabled(value);
    } catch {
      if (isCurrent(target)) setFailed(true);
    } finally {
      if (isCurrent(target)) setSaving(false);
    }
  }

  if (enabled === undefined && !failed) return null;
  return (
    <div className="settings-field settings-toggle-row">
      <div className="settings-toggle-text">
        <div className="settings-toggle-title">
          {t("gateway.delegationResume")}
        </div>
        <div className="settings-field-hint">
          {t("gateway.delegationResumeHint")}
        </div>
        {failed && (
          <div className="settings-gateway-error" role="alert">
            {t("gateway.delegationResumeError")}
          </div>
        )}
      </div>
      {enabled !== undefined && (
        <Toggle
          checked={enabled}
          disabled={saving || !target}
          label={t("gateway.delegationResume")}
          onCheckedChange={(next) => void save(next)}
        />
      )}
    </div>
  );
}
