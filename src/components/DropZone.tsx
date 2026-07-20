interface DropZoneProps {
  disabled: boolean;
  isDragging: boolean;
  onSelect: () => void;
}

export function DropZone({ disabled, isDragging, onSelect }: DropZoneProps) {
  return (
    <button
      className={`drop-zone${isDragging ? " drop-zone--dragging" : ""}`}
      type="button"
      disabled={disabled}
      onClick={onSelect}
      aria-label="选择 PKG、MPKG 或 TEX 文件"
    >
      <span className="drop-zone__title">拖放 PKG / MPKG / TEX 文件到这里</span>
      <span className="drop-zone__hint">支持批量导入 · 自动识别壁纸类型 · 队列处理</span>
    </button>
  );
}
