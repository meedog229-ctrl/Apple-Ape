import {
  AppWindow, ArrowDownToLine, ArrowUpFromLine, CircleStop, Clock, GitBranch, Hourglass, Keyboard, MousePointer2,
  MousePointerClick, Mouse, Move, Play, Repeat, RotateCw, Type,
} from 'lucide-react';
import type { ActionType } from '../../shared/types';

export const ACTION_COLORS: Record<ActionType, string> = {
  keyDown: '#60a5fa', keyUp: '#60a5fa', keyTap: '#60a5fa', text: '#60a5fa',
  mouseDown: '#34d399', mouseUp: '#34d399', mouseClick: '#34d399', mouseMove: '#2dd4bf', scroll: '#34d399',
  delay: '#fbbf24', waitFor: '#fbbf24',
  repeat: '#c084fc', while: '#c084fc', if: '#f472b6', runMacro: '#a78bfa', stop: '#f87171',
  activateWindow: '#94a3b8',
};

export function ActionIcon({ type, size = 14 }: { type: ActionType; size?: number }) {
  const p = { size, strokeWidth: 2 };
  switch (type) {
    case 'keyDown': return <ArrowDownToLine {...p} />;
    case 'keyUp': return <ArrowUpFromLine {...p} />;
    case 'keyTap': return <Keyboard {...p} />;
    case 'text': return <Type {...p} />;
    case 'mouseDown': return <MousePointerClick {...p} />;
    case 'mouseUp': return <MousePointer2 {...p} />;
    case 'mouseClick': return <Mouse {...p} />;
    case 'mouseMove': return <Move {...p} />;
    case 'scroll': return <RotateCw {...p} />;
    case 'delay': return <Clock {...p} />;
    case 'waitFor': return <Hourglass {...p} />;
    case 'repeat': return <Repeat {...p} />;
    case 'while': return <Repeat {...p} />;
    case 'if': return <GitBranch {...p} />;
    case 'runMacro': return <Play {...p} />;
    case 'stop': return <CircleStop {...p} />;
    case 'activateWindow': return <AppWindow {...p} />;
  }
}
