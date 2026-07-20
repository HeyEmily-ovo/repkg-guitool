interface PrimaryButtonProps {
  children: string;
  disabled?: boolean;
  processing?: boolean;
  onClick: () => void;
}

export function PrimaryButton({ children, disabled = false, processing = false, onClick }: PrimaryButtonProps) {
  return (
    <button
      className={`primary-button${processing ? " primary-button--processing" : ""}`}
      type="button"
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
