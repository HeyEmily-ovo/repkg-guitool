import { PrimaryButton } from "./PrimaryButton";

interface ExtractionSettingsProps {
  convertTex: boolean;
  copyProject: boolean;
  outputLabel: string;
  disabled: boolean;
  buttonLabel: string;
  buttonDisabled: boolean;
  processing: boolean;
  onConvertTexChange: (value: boolean) => void;
  onCopyProjectChange: (value: boolean) => void;
  onSelectOutput: () => void;
  onPrimaryAction: () => void;
}

export function ExtractionSettings(props: ExtractionSettingsProps) {
  return (
    <section className="settings-section" aria-labelledby="settings-title">
      <h2 id="settings-title">提取设置</h2>
      <div className="settings-card">
        <label className="setting-row">
          <input
            type="checkbox"
            checked={props.convertTex}
            disabled={props.disabled}
            onChange={(event) => props.onConvertTexChange(event.target.checked)}
          />
          <span>转换 TEX 为图片</span>
        </label>
        <label className="setting-row">
          <input
            type="checkbox"
            checked={props.copyProject}
            disabled={props.disabled}
            onChange={(event) => props.onCopyProjectChange(event.target.checked)}
          />
          <span>复制 project.json</span>
        </label>
        <button
          className="output-directory"
          type="button"
          disabled={props.disabled}
          onClick={props.onSelectOutput}
          title={props.outputLabel}
        >
          输出目录：<span>{props.outputLabel}</span>
        </button>
        <PrimaryButton
          disabled={props.buttonDisabled}
          processing={props.processing}
          onClick={props.onPrimaryAction}
        >
          {props.buttonLabel}
        </PrimaryButton>
      </div>
    </section>
  );
}
