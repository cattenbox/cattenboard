import { useEffect, useMemo, useRef, useState } from 'react';
import { Stage, Layer, Group, Rect } from 'react-konva';
import type { BoardShape } from '@/types';
import type { Messages } from '@/i18n';
import { ShapeNode, type ShapeNodeCallbacks } from '../components/ShapeNode';
import { loadBoardImage } from '../imageLoader';
import { getConnectorPointsForShapes } from '../canvasGeometry';
import type { FrameShape } from '../frames';
import { frameContent } from './pages';

const noop = () => {};
const callbacks: ShapeNodeCallbacks = {
  registerNode: noop,
  onConnectorClick: noop,
  onSelectShape: noop,
  onHoverShape: noop,
  onShapeDragStart: noop,
  onShapeDragMove: noop,
  onShapeDragEnd: noop,
  onShapeTransformEnd: noop,
  onConnectorTranslateEnd: noop,
  onOpenTextEditor: noop,
  onOpenArticle: noop,
};

function Picture({ src, children }: { src: string; children: (image?: HTMLImageElement) => React.ReactNode }) {
  const [image, set] = useState<HTMLImageElement>();
  useEffect(() => {
    let live = true;
    loadBoardImage(src)
      .then((img) => {
        if (live) set(img);
      })
      .catch(noop);
    return () => {
      live = false;
    };
  }, [src]);
  return children(image);
}

// Use the board's shape renderer with a separate, clipped camera. It never
// changes board viewport or selection and has no selection/comment layers.
export function FrameView({ frame, shapes, t }: { frame: FrameShape; shapes: BoardShape[]; t: Messages }) {
  const container = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height }),
    );
    observer.observe(container.current!);
    return () => observer.disconnect();
  }, []);
  const map = useMemo(() => new Map(shapes.map((s) => [s.id, s])), [shapes]);
  const items = useMemo(() => frameContent(shapes, frame), [shapes, frame]);
  const w = Math.max(1, Math.abs(frame.width)),
    h = Math.max(1, Math.abs(frame.height));
  const scale = Math.min(size.width / w, size.height / h);
  const x = Math.min(frame.x, frame.x + frame.width),
    y = Math.min(frame.y, frame.y + frame.height);
  return (
    <div className="wb-slide" ref={container} role="img" aria-label={frame.title}>
      {scale > 0 && (
        <Stage width={size.width} height={size.height} listening={false}>
          <Layer listening={false}>
            <Group
              x={(size.width - w * scale) / 2}
              y={(size.height - h * scale) / 2}
              scaleX={scale}
              scaleY={scale}
              clipX={0}
              clipY={0}
              clipWidth={w}
              clipHeight={h}
            >
              <Rect width={w} height={h} fill={frame.fill || '#fff'} />
              <Group rotation={-(frame.rotation ?? 0)} offsetX={x} offsetY={y}>
                {items.map((s) => {
                  const draw = (image?: HTMLImageElement) => (
                    <ShapeNode
                      key={s.id}
                      shape={s}
                      draggable={false}
                      showText
                      image={image}
                      callbacks={callbacks}
                      emptyArticleText={t.emptyArticle}
                      openArticleText={t.doubleClickOpenArticle}
                      connectorPoints={s.type === 'connector' ? getConnectorPointsForShapes(s, map) : undefined}
                    />
                  );
                  return s.type === 'image' ? (
                    <Picture key={s.id + s.src} src={s.src}>
                      {draw}
                    </Picture>
                  ) : (
                    draw()
                  );
                })}
              </Group>
            </Group>
          </Layer>
        </Stage>
      )}
    </div>
  );
}
