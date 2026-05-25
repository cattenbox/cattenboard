import { AlignCenter, AlignEndVertical, AlignHorizontalJustifyCenter, AlignLeft, AlignRight, AlignStartVertical, CornerDownRight, Ellipsis, Minus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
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

const fontFamilies = [
  { id: 'sans', label: 'Sans', value: 'Inter, ui-sans-serif, system-ui' },
  { id: 'serif', label: 'Serif', value: 'Georgia, ui-serif, serif' },
  { id: 'mono', label: 'Mono', value: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
];

export function Inspector({ selectedShape, style, t, shapeCount, onStyleChange, onTextChange, onClear }: InspectorProps) {
  const patchStyle = (patch: Partial<BoardStyle>) => onStyleChange({ ...style, ...patch });
  const selectedLabel = selectedShape ? t.shapeLabels[selectedShape.type] : t.defaults;
  const canEditText = selectedShape?.type === 'sticky' || selectedShape?.type === 'text' || selectedShape?.type === 'rectangle' || selectedShape?.type === 'ellipse';
  const isConnector = selectedShape?.type === 'connector';
  const currentTextColor = canEditText && selectedShape && 'textColor' in selectedShape ? selectedShape.textColor ?? style.textColor : style.textColor;
  const currentFontFamily = canEditText && selectedShape && 'fontFamily' in selectedShape ? selectedShape.fontFamily ?? style.fontFamily : style.fontFamily;
  const currentFontSize = canEditText && selectedShape && 'fontSize' in selectedShape ? selectedShape.fontSize ?? style.fontSize : style.fontSize;
  const currentTextAlign = canEditText && selectedShape && 'textAlign' in selectedShape ? selectedShape.textAlign ?? style.textAlign : style.textAlign;
  const currentVerticalAlign = canEditText && selectedShape && 'verticalAlign' in selectedShape ? selectedShape.verticalAlign ?? style.verticalAlign : style.verticalAlign;
  const iconSize = 15;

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
              <Button
                key={color}
                variant="ghost"
                size="icon-sm"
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
          <Input type="color" value={style.stroke} onChange={(event) => patchStyle({ stroke: event.target.value })} />
        </label>

        <label className="field">
          <span>{t.strokeWidth}</span>
          <Input
            type="range"
            min="1"
            max="16"
            value={style.strokeWidth}
            onChange={(event) => patchStyle({ strokeWidth: Number(event.target.value) })}
          />
        </label>

        {isConnector ? (
          <>
            <div className="field">
              <span>{t.connectorRouting}</span>
              <div className="icon-segmented-control">
                <Button type="button" variant="ghost" size="icon-sm" className={style.connectorRouting === 'straight' ? 'active' : ''} title={t.connectorStraight} aria-label={t.connectorStraight} onClick={() => patchStyle({ connectorRouting: 'straight' })}>
                  <Minus size={iconSize} />
                </Button>
                <Button type="button" variant="ghost" size="icon-sm" className={style.connectorRouting === 'elbow' ? 'active' : ''} title={t.connectorElbow} aria-label={t.connectorElbow} onClick={() => patchStyle({ connectorRouting: 'elbow' })}>
                  <CornerDownRight size={iconSize} />
                </Button>
              </div>
            </div>
            <div className="field">
              <span>{t.lineStyle}</span>
              <div className="icon-segmented-control">
                <Button type="button" variant="ghost" size="icon-sm" className={style.lineStyle === 'solid' ? 'active' : ''} title={t.lineSolid} aria-label={t.lineSolid} onClick={() => patchStyle({ lineStyle: 'solid' })}>
                  <Minus size={iconSize} />
                </Button>
                <Button type="button" variant="ghost" size="icon-sm" className={style.lineStyle === 'dashed' ? 'active' : ''} title={t.lineDashed} aria-label={t.lineDashed} onClick={() => patchStyle({ lineStyle: 'dashed' })}>
                  <Ellipsis size={iconSize} />
                </Button>
              </div>
            </div>
          </>
        ) : null}

        <label className="field">
          <span>{t.opacity}</span>
          <Input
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
          <Input
            type="number"
            min="12"
            max="96"
            value={currentFontSize}
            onChange={(event) => patchStyle({ fontSize: Number(event.target.value) })}
          />
        </label>

        {canEditText ? (
          <>
            <label className="field">
              <span>{t.textColor}</span>
              <Input type="color" value={currentTextColor} onChange={(event) => patchStyle({ textColor: event.target.value })} />
            </label>
            <div className="field">
              <span>{t.fontFamily}</span>
              <div className="font-family-control">
                {fontFamilies.map((font) => (
                  <Button key={font.id} type="button" variant="ghost" size="sm" className={currentFontFamily === font.value ? 'active' : ''} style={{ fontFamily: font.value }} onClick={() => patchStyle({ fontFamily: font.value })}>
                    {font.label}
                  </Button>
                ))}
              </div>
            </div>
            <div className="field">
              <span>{t.textAlign}</span>
              <div className="icon-segmented-control">
                <Button type="button" variant="ghost" size="icon-sm" className={currentTextAlign === 'left' ? 'active' : ''} title={t.alignLeft} aria-label={t.alignLeft} onClick={() => patchStyle({ textAlign: 'left' })}>
                  <AlignLeft size={iconSize} />
                </Button>
                <Button type="button" variant="ghost" size="icon-sm" className={currentTextAlign === 'center' ? 'active' : ''} title={t.alignCenter} aria-label={t.alignCenter} onClick={() => patchStyle({ textAlign: 'center' })}>
                  <AlignCenter size={iconSize} />
                </Button>
                <Button type="button" variant="ghost" size="icon-sm" className={currentTextAlign === 'right' ? 'active' : ''} title={t.alignRight} aria-label={t.alignRight} onClick={() => patchStyle({ textAlign: 'right' })}>
                  <AlignRight size={iconSize} />
                </Button>
              </div>
            </div>
            <div className="field">
              <span>{t.verticalAlign}</span>
              <div className="icon-segmented-control">
                <Button type="button" variant="ghost" size="icon-sm" className={currentVerticalAlign === 'top' ? 'active' : ''} title={t.alignTop} aria-label={t.alignTop} onClick={() => patchStyle({ verticalAlign: 'top' })}>
                  <AlignStartVertical size={iconSize} />
                </Button>
                <Button type="button" variant="ghost" size="icon-sm" className={currentVerticalAlign === 'middle' ? 'active' : ''} title={t.alignMiddle} aria-label={t.alignMiddle} onClick={() => patchStyle({ verticalAlign: 'middle' })}>
                  <AlignHorizontalJustifyCenter size={iconSize} />
                </Button>
                <Button type="button" variant="ghost" size="icon-sm" className={currentVerticalAlign === 'bottom' ? 'active' : ''} title={t.alignBottom} aria-label={t.alignBottom} onClick={() => patchStyle({ verticalAlign: 'bottom' })}>
                  <AlignEndVertical size={iconSize} />
                </Button>
              </div>
            </div>
          </>
        ) : null}

        {canEditText ? (
          <label className="field">
            <span>{t.content}</span>
            <Textarea
              className="text-editor"
              value={selectedShape.text ?? ''}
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

      <Button type="button" variant="destructive" className="danger-button" onClick={onClear}>
        {t.clearBoard}
      </Button>
    </aside>
  );
}
