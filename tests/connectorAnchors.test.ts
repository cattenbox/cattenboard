import { describe, expect, test } from 'bun:test';
import { getConnectorSnap, projectPointToShapeOutline } from '../src/features/board/connectorAnchors';
import { getConnectorAnchorPoint, getConnectorPointsForShapes } from '../src/features/board/canvasGeometry';
import type { BoardShape } from '../src/types';

const rect = (rotation?: number): BoardShape => ({ id: 'r', type: 'rectangle', x: 0, y: 0, width: 200, height: 100, fill: '#fff', stroke: '#000', strokeWidth: 2, opacity: 1, rotation });
const ellipse: BoardShape = { ...rect(), id: 'e', type: 'ellipse' };
const diamond: BoardShape = { ...rect(), id: 'd', type: 'diamond' };
const close = (actual: { x: number; y: number }, x: number, y: number) => { expect(actual.x).toBeCloseTo(x); expect(actual.y).toBeCloseTo(y); };

describe('outline projection', () => {
  test('rectangle points land on the nearest edge and anchors round-trip', () => {
    const projected = projectPointToShapeOutline(rect(), { x: 150, y: -20 });
    close(projected.point, 150, 0);
    expect(projected.anchor).toEqual({ x: 0.75, y: 0 });
    close(getConnectorAnchorPoint(rect(), projected.anchor), 150, 0);
  });

  test('ellipse uses the centre ray, including rotation', () => {
    const projected = projectPointToShapeOutline(ellipse, { x: 200, y: 50 });
    close(projected.point, 200, 50);
    const turned = projectPointToShapeOutline({ ...ellipse, rotation: 90 }, { x: -50, y: 100 });
    close(getConnectorAnchorPoint({ ...ellipse, rotation: 90 }, turned.anchor), turned.point.x, turned.point.y);
  });

  test('diamond intersects the centre ray with a sloping edge', () => {
    const projected = projectPointToShapeOutline(diamond, { x: 200, y: 0 });
    close(projected.point, 150, 25);
    expect(Math.abs((projected.point.x - 100) / 100) + Math.abs((projected.point.y - 50) / 50)).toBeCloseTo(1);
  });
});

describe('getConnectorSnap', () => {
  test('near a midpoint keeps the legacy side binding and clears anchor', () => {
    const snap = getConnectorSnap(rect(), { x: 204, y: 48 }, 1, { x: 400, y: 50 });
    expect(snap).toMatchObject({ bindingPoint: 'right', point: { x: 200, y: 50 } });
    expect(snap?.anchor).toBeUndefined();
  });

  test('an off-midpoint edge press stores an exact anchor', () => {
    const snap = getConnectorSnap(rect(), { x: 150, y: -5 }, 1, { x: 400, y: 50 });
    expect(snap?.anchor).toEqual({ x: 0.75, y: 0 });
    expect(snap?.bindingPoint).toBe('top');
  });

  test('deep interior presses remain automatic', () => {
    const snap = getConnectorSnap(rect(), { x: 100, y: 50 }, 1, { x: 400, y: 50 });
    expect(snap?.bindingPoint).toBeUndefined();
    expect(snap?.anchor).toBeUndefined();
    expect(snap?.point).toEqual({ x: 200, y: 50 });
  });
});

describe('routed connector geometry', () => {
  const shapes: BoardShape[] = [rect(), { ...rect(), id: 'b', x: 400, y: 0 }];
  test('an explicit anchor wins over the binding side midpoint', () => {
    const connector: BoardShape = { id: 'c', type: 'connector', points: [0, 0, 400, 50], stroke: '#000', strokeWidth: 2, startBindingId: 'r', endBindingId: 'b', startBindingPoint: 'right', endBindingPoint: 'left', endAnchor: { x: 0.25, y: 0 } };
    expect(getConnectorPointsForShapes(connector, shapes).slice(0, 4)).toEqual([200, 50, 450, 0]);
  });
  test('elbow uses the anchor side as its outgoing direction', () => {
    const connector: BoardShape = { id: 'c', type: 'connector', points: [200, 50, 400, 50], stroke: '#000', strokeWidth: 2, routing: 'elbow', startBindingId: 'r', endBindingId: 'b', startBindingPoint: 'right', endBindingPoint: 'left', endAnchor: { x: 0.25, y: 0 } };
    const points = getConnectorPointsForShapes(connector, shapes);
    expect(points.slice(-4)).toEqual([450, -24, 450, 0]);
    for (let index = 2; index < points.length; index += 2) {
      expect(points[index] === points[index - 2] || points[index + 1] === points[index - 1]).toBe(true);
    }
  });
});

import {getHeadingForShapeSide, resolveConnectorStoredPoints} from '../src/features/board/canvasGeometry';
import {cloneShapes} from '../src/features/board/shapeClipboard';
test('side headings use rotated normals independently of dimensions, signs and translation',()=>{
 for(const width of [40,400,-400]) for(const height of [40,400,-400]) for(const x of [-900,0,900]) {
  const shape={...rect(),width,height,x,y:100};
  expect(getHeadingForShapeSide(shape,'right')).toBe('right');
  expect(getHeadingForShapeSide({...shape,rotation:90},'right')).toBe('down');
  expect(getHeadingForShapeSide({...shape,rotation:180},'top')).toBe('down');
 }
});
test('detached copies preserve visible anchored ends and quadratic controls',()=>{
 const target={...rect(),x:300,y:200,rotation:90};
 const line:BoardShape={id:'c',type:'connector',points:[0,0,123,456,50,50],routing:'curve',stroke:'#000',strokeWidth:2,startBindingId:'r',startAnchor:{x:1,y:0.25},label:'Yes'};
 const source=[target,line];
 const resolved=resolveConnectorStoredPoints(line,source);
 expect(resolved.slice(0,2)).not.toEqual([0,0]);expect(resolved.slice(2,4)).toEqual([123,456]);
 const [copy]=cloneShapes([line],{x:24,y:24},()=> 'copy',source);
 expect(copy.type==='connector'&&copy.points).toEqual(resolved.map(v=>v+24));
 expect(copy).toMatchObject({label:'Yes',startBindingId:undefined,startAnchor:undefined,endAnchor:undefined});
});
