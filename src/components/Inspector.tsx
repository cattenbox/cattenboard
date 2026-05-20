import { colors } from '../boardData';
import type { Messages } from '../i18n';
import type { BoardShape, BoardStyle } from '../types';

type InspectorProps = {
  selectedShape?: BoardShape;
  style: BoardStyle;
  t: Messages;
  shapeCount: number;
  onStyleChange: (style: BoardStyle) => void;
  onTextChange: (text: string) => void;
  onClear: () => void;
};

export function Inspector({ selectedShape, style, t, shapeCount, onStyleChange, onTextChange, onClear }: InspectorProps) {
  const patchStyle = (patch: Partial<BoardStyle>) => onStyleChange({ ...style, ...patch });
  const selectedLabel = selectedShape ? t.shapeLabels[selectedShape.type] : t.defaults;
  const canEditText = selectedShape?.type === 'sticky' || selectedShape?.type === 'text';

  return (
    <aside className="inspector">
      <section>
        <div className="panel-heading">
          <h2>{t.style}</h2>
          <span>{selectedLabel}</span>
        </div>

        <label className="field">
          <span>{t.fill}</span>
          <div className="swatches">
            {colors.map((color) => (
              <button
                key={color}
                className={style.fill === color ? 'swatch active' : 'swatch'}
                style={{ background: color }}
                type="button"
                aria-label={`${t.fill} ${color}`}
                onClick={() => patchStyle({ fill: color })}
              />
            ))}
          </div>
        </label>

        <label className="field">
          <span>{t.stroke}</span>
          <input type="color" value={style.stroke} onChange={(event) => patchStyle({ stroke: event.target.value })} />
        </label>

        <label className="field">
          <span>{t.strokeWidth}</span>
          <input
            type="range"
            min="1"
            max="16"
            value={style.strokeWidth}
            onChange={(event) => patchStyle({ strokeWidth: Number(event.target.value) })}
          />
        </label>

        <label className="field">
          <span>{t.opacity}</span>
          <input
            type="range"
            min="0.2"
            max="1"
            step="0.05"
            value={style.opacity}
            onChange={(event) => patchStyle({ opacity: Number(event.target.value) })}
          />
        </label>

        <label className="field">
          <span>{t.fontSize}</span>
          <input
            type="number"
            min="12"
            max="96"
            value={style.fontSize}
            onChange={(event) => patchStyle({ fontSize: Number(event.target.value) })}
          />
        </label>

        {canEditText ? (
          <label className="field">
            <span>{t.content}</span>
            <textarea
              className="text-editor"
              value={selectedShape.text}
              rows={5}
              onChange={(event) => onTextChange(event.target.value)}
            />
          </label>
        ) : null}
      </section>

      <section>
        <div className="panel-heading">
          <h2>{t.layers}</h2>
          <span>{shapeCount}</span>
        </div>
        <div className="layer-list">
          {selectedShape ? (
            <div className="layer-row selected">
              <span>{selectedLabel}</span>
              <small>{selectedShape.id}</small>
            </div>
          ) : (
            <div className="empty-state">{t.emptySelection}</div>
          )}
        </div>
      </section>

      <button type="button" className="danger-button" onClick={onClear}>
        {t.clearBoard}
      </button>
    </aside>
  );
}
