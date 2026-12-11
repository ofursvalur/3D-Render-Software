import { useEffect, useRef, useImperativeHandle, forwardRef, useState } from 'react';
import { Viewer3D } from '../lib/scene3d.js';

const Viewer3DView = forwardRef(function Viewer3DView({ model }, ref) {
  const el = useRef(null);
  const viewer = useRef(null);
  const modelRef = useRef(model);
  modelRef.current = model;
  const [walking, setWalking] = useState(false);
  // The graphics card can take the 3D drawing away (a driver reset, too little graphics memory). If it does not
  // give it back by itself, the viewer is made again; gen counts those restarts.
  const [gen, setGen] = useState(0);
  const [trouble, setTrouble] = useState(null); // null, 'lost' (waiting) or 'failed' (no 3D)

  useEffect(() => {
    let v;
    try {
      v = new Viewer3D(el.current, { onWalkChange: setWalking });
    } catch (e) {
      console.error('3D view could not start', e);
      viewer.current = null;
      setTrouble('failed');
      return undefined;
    }
    viewer.current = v;
    setTrouble(null);
    if (gen && modelRef.current) v.setModel(modelRef.current);
    const canvas = v.renderer.domElement;
    let timer = null;
    const onLost = () => {
      console.warn('3D view: the graphics card dropped the drawing context');
      setTrouble('lost');
      timer = setTimeout(() => setGen((g) => g + 1), 2500);
    };
    const onRestored = () => { clearTimeout(timer); setTrouble(null); };
    canvas.addEventListener('webglcontextlost', onLost);
    canvas.addEventListener('webglcontextrestored', onRestored);
    return () => {
      clearTimeout(timer);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      v.dispose();
      if (viewer.current === v) viewer.current = null;
    };
  }, [gen]);

  useEffect(() => { viewer.current?.setModel(model); }, [model]);

  useImperativeHandle(ref, () => ({
    exportGLB: () => viewer.current.exportGLB(),
    screenshot: () => viewer.current.screenshot(),
    renderImage: (px) => viewer.current.renderImage(px),
    renderImageHQ: (px, opts) => viewer.current.renderImageHQ(px, opts),
  }));

  return (
    <div className="viewer3d">
      <div ref={el} className="viewer3d-canvas" />
      {trouble && (
        <div className="viewer3d-trouble">
          {trouble === 'lost'
            ? <p>The graphics card reset the 3D view. Starting it again…</p>
            : <>
                <p>The 3D view could not start: the graphics card did not give it a drawing surface. Closing other 3D programs or restarting Plan3D usually helps.</p>
                <button onClick={() => setGen((g) => g + 1)}>Try again</button>
              </>}
        </div>
      )}
      <div className="view-buttons">
        <button onClick={() => viewer.current?.resetView()} title="Reset camera">⟲ Overview</button>
        <button onClick={() => viewer.current?.topView()} title="Look straight down">▣ Top</button>
        <button onClick={() => viewer.current?.streetView()} title="Stand in front of the building at eye level; click again for the next corner">🧍 Street</button>
        <button className={walking ? 'active' : ''} onClick={() => viewer.current?.setWalk(!walking)} title="First-person walk-through">🚶 Walk</button>
      </div>
      {walking && <div className="walk-help">W A S D to move · mouse to look · Shift to run · Esc to stop</div>}
      {!walking && <div className="orbit-help">Drag to rotate · right-drag to pan · scroll to zoom</div>}
    </div>
  );
});

export default Viewer3DView;
