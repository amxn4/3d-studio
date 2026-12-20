import { useEffect, useRef } from 'react';
import { registerOrb, unregisterOrb, type OrbInstance } from '../gl/orbBloop';

interface OrbCanvasProps {
  color: string;
  size?: number;
  seed?: number;
  water?: number;
  level?: number;
  orbState?: number;
  className?: string;
}

export function OrbCanvas({
  color,
  size = 112,
  seed = 1,
  water = 0.55,
  level = 0.3,
  orbState = 0,
  className = '',
}: OrbCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const instanceRef = useRef<OrbInstance | null>(null);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const inst = registerOrb(cv, color, { seed, water, state: orbState });
    instanceRef.current = inst;
    return () => {
      unregisterOrb(inst);
      instanceRef.current = null;
    };
  }, [seed]);

  useEffect(() => {
    if (instanceRef.current) {
      instanceRef.current.color = color;
    }
  }, [color]);

  useEffect(() => {
    if (instanceRef.current) {
      instanceRef.current.target = Math.max(0, Math.min(1, level));
    }
  }, [level]);

  useEffect(() => {
    if (instanceRef.current) {
      instanceRef.current.state = orbState;
    }
  }, [orbState]);

  useEffect(() => {
    if (instanceRef.current) {
      instanceRef.current.water = water;
    }
  }, [water]);

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      className={`block w-full h-full ${className}`}
      aria-hidden="true"
    />
  );
}
