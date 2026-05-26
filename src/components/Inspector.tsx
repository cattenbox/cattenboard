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

const fieldClassName = 'grid gap-1.5 text-xs font-semibold text-slate-500';
const inputControlClassName =
  'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-[color:var(--theme)] focus:ring-2 focus:ring-[rgba(var(--theme-rgb),0.12)]';
const segmentedClassName = 'inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1';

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
    <aside className="fixed right-4 top-[104px] z-50 grid max-h-[calc(100vh-130px)] w-[286px] gap-4 overflow-auto rounded-lg border border-[color:var(--line)] bg-white/95 p-4 shadow-sm backdrop-blur-md max-[1050px]:hidden">
      <section>
        <div className="flex items-start justify-between gap-3">
          <h2 className="m-0 text-base font-bold text-slate-950">{t.style}</h2>
          <span>{selectedLabel}</span>
        </div>

        <label className={fieldClassName}>
          <span>{t.fill}</span>
          <div className="grid grid-cols-6 gap-2">
            {colors.map((color) => (
              <Button
                key={color}
                variant="ghost"
                size="icon-sm"
                className={style.fill === color ? 'aspect-square rounded-lg border border-slate-300 outline outline-2 outline-offset-2 outline-cyan-600' : 'aspect-square rounded-lg border border-slate-300'}
                style={{ background: color }}
                type="button"
                aria-label={`${t.fill} ${color}`}
                onClick={() => patchStyle({ fill: color })}
              />
            ))}
          </div>
        </label>

        <label className={fieldClassName}>
          <span>{t.stroke}</span>
          <Input type="color" value={style.stroke} onChange={(event) => patchStyle({ stroke: event.target.value })} />
        </label>

        <label className={fieldClassName}>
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
            <div className={fieldClassName}>
              <span>{t.connectorRouting}</span>
              <div className={segmentedClassName}>
                <Button type="button" variant="ghost" size="icon-sm" className={style.connectorRouting === 'straight' ? 'active' : ''} title={t.connectorStraight} aria-label={t.connectorStraight} onClick={() => patchStyle({ connectorRouting: 'straight' })}>
                  <Minus size={iconSize} />
                </Button>
                <Button type="button" variant="ghost" size="icon-sm" className={style.connectorRouting === 'elbow' ? 'active' : ''} title={t.connectorElbow} aria-label={t.connectorElbow} onClick={() => patchStyle({ connectorRouting: 'elbow' })}>
                  <CornerDownRight size={iconSize} />
                </Button>
              </div>
            </div>
            <div className={fieldClassName}>
              <span>{t.lineStyle}</span>
              <div className={segmentedClassName}>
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

        <label className={fieldClassName}>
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

        <label className={fieldClassName}>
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
            <label className={fieldClassName}>
              <span>{t.textColor}</span>
              <Input type="color" value={currentTextColor} onChange={(event) => patchStyle({ textColor: event.target.value })} />
            </label>
            <div className={fieldClassName}>
              <span>{t.fontFamily}</span>
              <div className={segmentedClassName}>
                {fontFamilies.map((font) => (
                  <Button key={font.id} type="button" variant="ghost" size="sm" className={currentFontFamily === font.value ? 'active' : ''} style={{ fontFamily: font.value }} onClick={() => patchStyle({ fontFamily: font.value })}>
                    {font.label}
                  </Button>
                ))}
              </div>
            </div>
            <div className={fieldClassName}>
              <span>{t.textAlign}</span>
              <div className={segmentedClassName}>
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
            <div className={fieldClassName}>
              <span>{t.verticalAlign}</span>
              <div className={segmentedClassName}>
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
          <label className={fieldClassName}>
            <span>{t.content}</span>
            <Textarea
              className={inputControlClassName}
              value={selectedShape.text ?? ''}
              rows={5}
              onChange={(event) => onTextChange(event.target.value)}
            />
          </label>
        ) : null}
      </section>

      <section>
        <div className="flex items-start justify-between gap-3">
          <h2 className="m-0 text-base font-bold text-slate-950">{t.layers}</h2>
          <span>{shapeCount}</span>
        </div>
        <div className="grid min-h-16 gap-2">
          {selectedShape ? (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-900">
              <span>{selectedLabel}</span>
              <small>{selectedShape.id}</small>
            </div>
          ) : (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">{t.emptySelection}</div>
          )}
        </div>
      </section>

      <Button type="button" variant="destructive" className="w-full border border-red-200 bg-red-50 text-red-700 hover:bg-red-100" onClick={onClear}>
        {t.clearBoard}
      </Button>
    </aside>
  );
}
