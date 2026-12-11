import { useState } from 'react';
import {
  AlignCenter,
  AlignEndVertical,
  AlignHorizontalJustifyCenter,
  AlignLeft,
  AlignRight,
  AlignStartVertical,
  AlignStartHorizontal,
  AlignEndHorizontal,
  Ellipsis,
  Minus,
  ChevronDown,
  ChevronRight,
  Check,
  ArrowRight,
  ArrowLeftRight,
  AlignHorizontalDistributeCenter,
  AlignVerticalDistributeCenter,
  AlignVerticalJustifyCenter,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  Group,
  Lock,
  LockOpen,
  Spline,
  CornerDownRight,
  GripHorizontal,
  Square,
  SquareRoundCorner,
  Ban,
  Ungroup,
} from 'lucide-react';
import type { ComponentType } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { colors } from '../boardData';
import type { Messages } from '../i18n';
import type { BoardShape, BoardStyle } from '../types';
import type { BoardCommand } from '@/features/board/canvasShortcuts';
import { selectionStyle } from '@/features/board/shapeStyle';
import { isBoxShape, isTextBearingShape } from '@/features/board/shapeKinds';

type InspectorProps = {
  selectedShapes: BoardShape[];
  /** The defaults for new shapes; shown when nothing is selected. */
  style: BoardStyle;
  t: Messages;
  shapeCount: number;
  /** Only the settings that changed. */
  onStyleChange: (patch: Partial<BoardStyle>) => void;
  onCommand: (command: BoardCommand) => void;
  onTextChange: (text: string) => void;
  onClear: () => void;
};

const fontFamilies = [
  { id: 'sans', label: 'Sans', value: 'Inter, ui-sans-serif, system-ui' },
  { id: 'serif', label: 'Serif', value: 'Georgia, ui-serif, serif' },
  { id: 'mono', label: 'Mono', value: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
];

const fieldClassName = 'grid gap-1.5 text-xs font-bold text-slate-500 dark:text-slate-400';
const inputControlClassName =
  'w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-[color:var(--theme)] focus:ring-2 focus:ring-[rgba(var(--theme-rgb),0.12)]';
const segmentedClassName = 'inline-flex rounded-lg border border-slate-200/80 dark:border-slate-800/80 bg-slate-50 dark:bg-slate-900/50 p-0.5';

export function Inspector({ selectedShapes, style: defaultStyle, t, shapeCount, onStyleChange, onCommand, onTextChange, onClear }: InspectorProps) {
  const [openSections, setOpenSections] = useState({
    style: true,
    text: true,
    layers: true,
    arrange: true,
  });

  const toggleSection = (section: keyof typeof openSections) => {
    setOpenSections((prev) => ({ ...prev, [section]: !prev[section] }));
  };

  // The panel shows what the selection actually has (the defaults when
  // nothing is selected) and changes one setting at a time.
  const { style, mixed } = selectionStyle(selectedShapes, defaultStyle);
  const patchStyle = (patch: Partial<BoardStyle>) => onStyleChange(patch);
  const selectedShape = selectedShapes.length === 1 ? selectedShapes[0] : undefined;
  const editableCount = selectedShapes.filter((shape) => !shape.locked).length;
  const hasLocked = selectedShapes.some((shape) => shape.locked);
  const hasGroup = selectedShapes.some((shape) => shape.groupId !== undefined);
  const selectedLabel =
    selectedShapes.length === 0 ? t.defaults : selectedShape ? t.shapeLabels[selectedShape.type] : t.selectedCount(selectedShapes.length);
  const canEditText = selectedShapes.some(isTextBearingShape);
  const hasBox = selectedShapes.some(isBoxShape);
  const hasRectangle = selectedShapes.some((shape) => shape.type === 'rectangle');
  const isCustomFill = style.fill !== 'transparent' && !colors.includes(style.fill);
  const isConnector = selectedShapes.some((shape) => shape.type === 'connector');
  const currentTextColor = style.textColor;
  const currentFontFamily = style.fontFamily;
  const currentFontSize = style.fontSize;
  const currentTextAlign = style.textAlign;
  const currentVerticalAlign = style.verticalAlign;
  const currentLineStyle = style.lineStyle;
  const currentArrowHead = style.connectorArrowHead;
  const currentRouting = style.connectorRouting;
  const mixedHint = (key: keyof BoardStyle) => (mixed.has(key) ? <span className="font-normal normal-case text-slate-400"> · {t.mixedValues}</span> : null);
  const iconSize = 14;

  const commandButton = (command: Exclude<BoardCommand, 'toggleLock'>, Icon: ComponentType<{ size?: number }>, enabled = true) => (
    <Button
      key={command}
      type="button"
      variant="ghost"
      size="icon-sm"
      className="size-8 rounded-lg border border-slate-200/80 dark:border-slate-800/80 text-slate-600 dark:text-slate-300 hover:text-[color:var(--theme)] disabled:opacity-40"
      title={t.commandLabels[command]}
      aria-label={t.commandLabels[command]}
      disabled={!enabled}
      onClick={() => onCommand(command)}
    >
      <Icon size={15} />
    </Button>
  );

  const renderSectionHeader = (title: string, isOpen: boolean, onToggle: () => void) => (
    <button
      type="button"
      onClick={onToggle}
      className="flex w-full items-center justify-between pb-2 pt-1.5 text-[11px] font-black uppercase tracking-wider text-slate-400 dark:text-slate-500 hover:text-slate-650 dark:hover:text-slate-350 transition-colors border-b border-slate-100 dark:border-slate-800 mb-3"
    >
      <span>{title}</span>
      {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
    </button>
  );

  return (
    <aside aria-labelledby="board-inspector-heading" className="fixed right-4 top-[104px] z-[50] grid max-h-[calc(100vh-130px)] w-[290px] gap-4.5 overflow-auto rounded-xl p-4 max-[1279px]:hidden glass-panel">
      
      {/* Header Info */}
      <div className="flex items-center justify-between border-b border-slate-150 dark:border-slate-800/60 pb-3">
        <h2 id="board-inspector-heading" className="m-0 text-[15px] font-black text-slate-900 dark:text-slate-100">{t.style}</h2>
        <span className="text-xs font-bold text-slate-500 dark:text-slate-400 px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800">{selectedLabel}</span>
      </div>

      {/* Section 1: Style & Aesthetics */}
      <section className="grid gap-3.5">
        {renderSectionHeader(t.style, openSections.style, () => toggleSection('style'))}
        
        {openSections.style && (
          <div className="grid gap-3.5 animate-in fade-in duration-200">
            <label className={fieldClassName}>
              <span>{t.fill}{mixedHint('fill')}</span>
              <div className="grid grid-cols-6 gap-2">
                {colors.map((color) => (
                  <Button
                    key={color}
                    variant="ghost"
                    size="icon-sm"
                    className={`size-7 rounded-full border border-slate-200 dark:border-slate-800 hover:scale-108 transition-transform relative p-0 overflow-hidden shrink-0 ${
                      style.fill === color ? 'ring-2 ring-offset-2 ring-[color:var(--theme)] scale-102' : ''
                    }`}
                    style={{ background: color }}
                    type="button"
                    aria-label={`${t.fill} ${color}`}
                    onClick={() => patchStyle({ fill: color })}
                  >
                    {style.fill === color && (
                      <span className="absolute inset-0 flex items-center justify-center text-slate-800 drop-shadow-sm">
                        <Check size={11} strokeWidth={3} />
                      </span>
                    )}
                  </Button>
                ))}
              </div>
              <div className="mt-1 flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className={`size-7 shrink-0 rounded-full border border-slate-200 dark:border-slate-800 p-0 text-slate-400 ${
                    style.fill === 'transparent' ? 'ring-2 ring-offset-2 ring-[color:var(--theme)]' : ''
                  }`}
                  type="button"
                  title={t.fillTransparent}
                  aria-label={t.fillTransparent}
                  aria-pressed={style.fill === 'transparent'}
                  onClick={() => patchStyle({ fill: 'transparent' })}
                >
                  <Ban size={14} />
                </Button>
                <div className={`flex h-7 flex-1 items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 ${isCustomFill ? 'ring-2 ring-[color:var(--theme)]' : ''}`}>
                  <input
                    type="color"
                    className="size-4 border-0 p-0 rounded cursor-pointer bg-transparent"
                    aria-label={t.customColor}
                    value={style.fill === 'transparent' ? '#ffffff' : style.fill}
                    onChange={(event) => patchStyle({ fill: event.target.value })}
                  />
                  <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">{t.customColor}</span>
                </div>
              </div>
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className={fieldClassName}>
                <span>{t.stroke}{mixedHint('stroke')}</span>
                <div className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-1.5 h-9.5">
                  <input
                    type="color"
                    className="size-5 border-0 p-0 rounded-md cursor-pointer bg-transparent"
                    value={style.stroke}
                    onChange={(event) => patchStyle({ stroke: event.target.value })}
                  />
                  <span className="text-[11px] font-mono text-slate-600 dark:text-slate-400 uppercase leading-none">{style.stroke}</span>
                </div>
              </label>

              <label className={fieldClassName}>
                <span>{t.fontSize}</span>
                <Input
                  type="number"
                  min="12"
                  max="96"
                  className="h-9.5 rounded-lg border border-slate-200 dark:border-slate-850 px-2.5 text-xs text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-900"
                  value={currentFontSize}
                  onChange={(event) => patchStyle({ fontSize: Number(event.target.value) })}
                />
              </label>
            </div>

            <label className={fieldClassName}>
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                <span>{t.strokeWidth}</span>
                <span className="font-mono text-[11px] font-bold">{style.strokeWidth}px</span>
              </div>
              <input
                type="range"
                className="sleek-slider my-1.5"
                min="1"
                max="16"
                value={style.strokeWidth}
                onChange={(event) => patchStyle({ strokeWidth: Number(event.target.value) })}
              />
            </label>

            <label className={fieldClassName}>
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                <span>{t.opacity}</span>
                <span className="font-mono text-[11px] font-bold">{Math.round(style.opacity * 100)}%</span>
              </div>
              <input
                type="range"
                className="sleek-slider my-1.5"
                min="0.2"
                max="1"
                step="0.05"
                value={style.opacity}
                onChange={(event) => patchStyle({ opacity: Number(event.target.value) })}
              />
            </label>

            {(isConnector || hasBox) && (
              <div className="grid gap-3 border-t border-slate-100 dark:border-slate-800/80 pt-3">
                {hasRectangle && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-500 dark:text-slate-400">{t.corners}</span>
                    <div className={segmentedClassName}>
                      {([[false, t.cornersRound, SquareRoundCorner], [true, t.cornersSharp, Square]] as const).map(([sharp, label, Icon]) => (
                        <Button
                          key={label}
                          type="button"
                          variant="ghost"
                          className={`h-6.5 px-2.5 text-xs rounded-md font-medium transition-all ${
                            style.sharpCorners === sharp
                              ? 'bg-white dark:bg-slate-850 shadow-sm border border-slate-200/40 dark:border-slate-700/50 text-slate-900 dark:text-slate-100 font-bold'
                              : 'text-slate-500 hover:text-slate-700'
                          }`}
                          title={label}
                          aria-label={label}
                          aria-pressed={style.sharpCorners === sharp}
                          onClick={() => patchStyle({ sharpCorners: sharp })}
                        >
                          <Icon size={iconSize} />
                        </Button>
                      ))}
                    </div>
                  </div>
                )}

                {isConnector && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-500 dark:text-slate-400">{t.connectorRoutingLabel}</span>
                  <div className={segmentedClassName}>
                    {([['straight', t.routingStraight, Minus], ['curve', t.routingCurve, Spline], ['elbow', t.routingElbow, CornerDownRight]] as const).map(([routing, label, Icon]) => (
                      <Button
                        key={routing}
                        type="button"
                        variant="ghost"
                        className={`h-6.5 px-2.5 text-xs rounded-md font-medium transition-all ${
                          currentRouting === routing
                            ? 'bg-white dark:bg-slate-850 shadow-sm border border-slate-200/40 dark:border-slate-700/50 text-slate-900 dark:text-slate-100 font-bold'
                            : 'text-slate-500 hover:text-slate-700'
                        }`}
                        title={label}
                        aria-label={label}
                        aria-pressed={currentRouting === routing}
                        onClick={() => patchStyle({ connectorRouting: routing })}
                      >
                        <Icon size={iconSize} />
                      </Button>
                    ))}
                  </div>
                </div>
                )}

                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-500 dark:text-slate-400">{t.lineStyle}</span>
                  <div className={segmentedClassName}>
                    <Button
                      type="button"
                      variant="ghost"
                      className={`h-6.5 px-2.5 text-xs rounded-md font-medium transition-all ${
                        currentLineStyle === 'solid'
                          ? 'bg-white dark:bg-slate-850 shadow-sm border border-slate-200/40 dark:border-slate-700/50 text-slate-900 dark:text-slate-100 font-bold'
                          : 'text-slate-500 hover:text-slate-700'
                      }`}
                      title={t.lineSolid}
                      aria-label={t.lineSolid}
                      onClick={() => patchStyle({ lineStyle: 'solid' })}
                    >
                      <Minus size={iconSize} />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      className={`h-6.5 px-2.5 text-xs rounded-md font-medium transition-all ${
                        currentLineStyle === 'dashed'
                          ? 'bg-white dark:bg-slate-850 shadow-sm border border-slate-200/40 dark:border-slate-700/50 text-slate-900 dark:text-slate-100 font-bold'
                          : 'text-slate-500 hover:text-slate-700'
                      }`}
                      title={t.lineDashed}
                      aria-label={t.lineDashed}
                      onClick={() => patchStyle({ lineStyle: 'dashed' })}
                    >
                      <Ellipsis size={iconSize} />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      className={`h-6.5 px-2.5 text-xs rounded-md font-medium transition-all ${
                        currentLineStyle === 'dotted'
                          ? 'bg-white dark:bg-slate-850 shadow-sm border border-slate-200/40 dark:border-slate-700/50 text-slate-900 dark:text-slate-100 font-bold'
                          : 'text-slate-500 hover:text-slate-700'
                      }`}
                      title={t.lineDotted}
                      aria-label={t.lineDotted}
                      onClick={() => patchStyle({ lineStyle: 'dotted' })}
                    >
                      <GripHorizontal size={iconSize} />
                    </Button>
                  </div>
                </div>

                {isConnector && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-500 dark:text-slate-400">{t.arrowHead}</span>
                  <div className={segmentedClassName}>
                    <Button
                      type="button"
                      variant="ghost"
                      className={`h-6.5 px-2.5 text-xs rounded-md font-medium transition-all ${
                        currentArrowHead === 'none'
                          ? 'bg-white dark:bg-slate-850 shadow-sm border border-slate-200/40 dark:border-slate-700/50 text-slate-900 dark:text-slate-100 font-bold'
                          : 'text-slate-500 hover:text-slate-700'
                      }`}
                      title={t.arrowHeadNone}
                      aria-label={t.arrowHeadNone}
                      onClick={() => patchStyle({ connectorArrowHead: 'none' })}
                    >
                      <Minus size={iconSize} />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      className={`h-6.5 px-2.5 text-xs rounded-md font-medium transition-all ${
                        currentArrowHead === 'end'
                          ? 'bg-white dark:bg-slate-850 shadow-sm border border-slate-200/40 dark:border-slate-700/50 text-slate-900 dark:text-slate-100 font-bold'
                          : 'text-slate-500 hover:text-slate-700'
                      }`}
                      title={t.arrowHeadEnd}
                      aria-label={t.arrowHeadEnd}
                      onClick={() => patchStyle({ connectorArrowHead: 'end' })}
                    >
                      <ArrowRight size={iconSize} />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      className={`h-6.5 px-2.5 text-xs rounded-md font-medium transition-all ${
                        currentArrowHead === 'both'
                          ? 'bg-white dark:bg-slate-850 shadow-sm border border-slate-200/40 dark:border-slate-700/50 text-slate-900 dark:text-slate-100 font-bold'
                          : 'text-slate-500 hover:text-slate-700'
                      }`}
                      title={t.arrowHeadBoth}
                      aria-label={t.arrowHeadBoth}
                      onClick={() => patchStyle({ connectorArrowHead: 'both' })}
                    >
                      <ArrowLeftRight size={iconSize} />
                    </Button>
                  </div>
                </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Section 2: Text & Typography */}
      {canEditText && (
        <section className="grid gap-3.5">
          {renderSectionHeader(t.fontFamily, openSections.text, () => toggleSection('text'))}
          
          {openSections.text && (
            <div className="grid gap-3.5 animate-in fade-in duration-200">
              <label className={fieldClassName}>
                <span>{t.textColor}</span>
                <div className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-1.5 h-9.5">
                  <input
                    type="color"
                    className="size-5 border-0 p-0 rounded-md cursor-pointer bg-transparent"
                    value={currentTextColor}
                    onChange={(event) => patchStyle({ textColor: event.target.value })}
                  />
                  <span className="text-[11px] font-mono text-slate-650 dark:text-slate-400 uppercase leading-none">{currentTextColor}</span>
                </div>
              </label>

              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-bold text-slate-500 dark:text-slate-400">{t.fontFamily}</span>
                <div className={`${segmentedClassName} justify-stretch`}>
                  {fontFamilies.map((font) => (
                    <Button
                      key={font.id}
                      type="button"
                      variant="ghost"
                      className={`h-7 flex-1 text-[11px] rounded-md font-medium transition-all ${
                        currentFontFamily === font.value
                          ? 'bg-white dark:bg-slate-850 shadow-sm border border-slate-200/40 dark:border-slate-700/50 text-slate-900 dark:text-slate-100 font-bold'
                          : 'text-slate-500 hover:text-slate-700'
                      }`}
                      style={{ fontFamily: font.value }}
                      onClick={() => patchStyle({ fontFamily: font.value })}
                    >
                      {font.label}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-500 dark:text-slate-400">{t.textAlign}</span>
                <div className={segmentedClassName}>
                  <Button
                    type="button"
                    variant="ghost"
                    className={`h-6.5 px-2.5 text-xs rounded-md transition-all ${
                      currentTextAlign === 'left' ? 'bg-white dark:bg-slate-850 shadow-sm border border-slate-200/40 dark:border-slate-700/50 text-slate-900 dark:text-slate-100' : 'text-slate-500'
                    }`}
                    title={t.alignLeft}
                    aria-label={t.alignLeft}
                    onClick={() => patchStyle({ textAlign: 'left' })}
                  >
                    <AlignLeft size={iconSize} />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className={`h-6.5 px-2.5 text-xs rounded-md transition-all ${
                      currentTextAlign === 'center' ? 'bg-white dark:bg-slate-850 shadow-sm border border-slate-200/40 dark:border-slate-700/50 text-slate-900 dark:text-slate-100' : 'text-slate-500'
                    }`}
                    title={t.alignCenter}
                    aria-label={t.alignCenter}
                    onClick={() => patchStyle({ textAlign: 'center' })}
                  >
                    <AlignCenter size={iconSize} />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className={`h-6.5 px-2.5 text-xs rounded-md transition-all ${
                      currentTextAlign === 'right' ? 'bg-white dark:bg-slate-850 shadow-sm border border-slate-200/40 dark:border-slate-700/50 text-slate-900 dark:text-slate-100' : 'text-slate-500'
                    }`}
                    title={t.alignRight}
                    aria-label={t.alignRight}
                    onClick={() => patchStyle({ textAlign: 'right' })}
                  >
                    <AlignRight size={iconSize} />
                  </Button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-500 dark:text-slate-400">{t.verticalAlign}</span>
                <div className={segmentedClassName}>
                  <Button
                    type="button"
                    variant="ghost"
                    className={`h-6.5 px-2.5 text-xs rounded-md transition-all ${
                      currentVerticalAlign === 'top' ? 'bg-white dark:bg-slate-850 shadow-sm border border-slate-200/40 dark:border-slate-700/50 text-slate-900 dark:text-slate-100' : 'text-slate-500'
                    }`}
                    title={t.alignTop}
                    aria-label={t.alignTop}
                    onClick={() => patchStyle({ verticalAlign: 'top' })}
                  >
                    <AlignStartVertical size={iconSize} />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className={`h-6.5 px-2.5 text-xs rounded-md transition-all ${
                      currentVerticalAlign === 'middle' ? 'bg-white dark:bg-slate-850 shadow-sm border border-slate-200/40 dark:border-slate-700/50 text-slate-900 dark:text-slate-100' : 'text-slate-500'
                    }`}
                    title={t.alignMiddle}
                    aria-label={t.alignMiddle}
                    onClick={() => patchStyle({ verticalAlign: 'middle' })}
                  >
                    <AlignHorizontalJustifyCenter size={iconSize} />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className={`h-6.5 px-2.5 text-xs rounded-md transition-all ${
                      currentVerticalAlign === 'bottom' ? 'bg-white dark:bg-slate-850 shadow-sm border border-slate-200/40 dark:border-slate-700/50 text-slate-900 dark:text-slate-100' : 'text-slate-500'
                    }`}
                    title={t.alignBottom}
                    aria-label={t.alignBottom}
                    onClick={() => patchStyle({ verticalAlign: 'bottom' })}
                  >
                    <AlignEndVertical size={iconSize} />
                  </Button>
                </div>
              </div>

              {selectedShape && 'text' in selectedShape ? (
                <label className={fieldClassName}>
                  <span>{t.content}</span>
                  <Textarea
                    className={inputControlClassName}
                    value={selectedShape.text ?? ''}
                    rows={4}
                    onChange={(event) => onTextChange(event.target.value)}
                  />
                </label>
              ) : null}
            </div>
          )}
        </section>
      )}

      {/* Section: Arrange (only with a selection) */}
      {selectedShapes.length > 0 && (
        <section className="grid gap-3.5">
          {renderSectionHeader(t.arrange, openSections.arrange, () => toggleSection('arrange'))}

          {openSections.arrange && (
            <div className="grid gap-2.5 animate-in fade-in duration-200">
              {editableCount > 0 && (
                <div className="flex flex-wrap gap-1">
                  {commandButton('bringToFront', ArrowUpToLine)}
                  {commandButton('bringForward', ArrowUp)}
                  {commandButton('sendBackward', ArrowDown)}
                  {commandButton('sendToBack', ArrowDownToLine)}
                </div>
              )}
              {editableCount > 1 && (
                <div className="flex flex-wrap gap-1">
                  {commandButton('alignLeft', AlignStartVertical)}
                  {commandButton('alignCenterX', AlignHorizontalJustifyCenter)}
                  {commandButton('alignRight', AlignEndVertical)}
                  {commandButton('alignTop', AlignStartHorizontal)}
                  {commandButton('alignCenterY', AlignVerticalJustifyCenter)}
                  {commandButton('alignBottom', AlignEndHorizontal)}
                  {commandButton('distributeHorizontal', AlignHorizontalDistributeCenter, editableCount > 2)}
                  {commandButton('distributeVertical', AlignVerticalDistributeCenter, editableCount > 2)}
                </div>
              )}
              <div className="flex flex-wrap gap-1">
                {editableCount > 1 ? commandButton('group', Group) : null}
                {editableCount > 0 && hasGroup ? commandButton('ungroup', Ungroup) : null}
                {hasLocked ? commandButton('unlock', LockOpen) : commandButton('lock', Lock)}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Section 3: Layers */}
      <section className="grid gap-3.5">
        {renderSectionHeader(t.layers, openSections.layers, () => toggleSection('layers'))}
        
        {openSections.layers && (
          <div className="grid gap-3 animate-in fade-in duration-200">
            <div className="flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400 px-1">
              <span>{t.layers}</span>
              <span className="font-mono text-[11px] bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded-full">{shapeCount}</span>
            </div>
            <div className="grid min-h-12 gap-1.5">
              {selectedShapes.length > 1 ? (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/30 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-300">{selectedLabel}</div>
              ) : selectedShape ? (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/30 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-300">
                  <span>{selectedLabel}</span>
                  <small className="font-mono text-[10px] text-slate-450 dark:text-slate-500">{selectedShape.id}</small>
                </div>
              ) : (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/30 p-3 text-xs text-center text-slate-450 dark:text-slate-500 font-semibold">{t.emptySelection}</div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Clear Button */}
      <Button type="button" variant="destructive" className="w-full border border-red-200/50 dark:border-red-900/30 bg-red-50 dark:bg-red-950/20 text-red-750 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/40 rounded-lg text-xs font-bold h-9 mt-1.5 shadow-none" onClick={onClear}>
        {t.clearBoard}
      </Button>
    </aside>
  );
}
