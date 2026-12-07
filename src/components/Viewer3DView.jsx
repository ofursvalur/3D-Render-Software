import { useEffect, useRef, useImperativeHandle, forwardRef, useState } from 'react';
import { Viewer3D } from '../lib/scene3d.js';

const Viewer3DView = forwardRef(function Viewer3DView({ model }, ref) {
  const el = useRef(null);
  const viewer = useRef(null);
  const [walking, setWalking] = useState(false);

  useEffect(() => {
    viewer.current = new Viewer3D(el.current, { onWalkChange: setWalking });
    return () => viewer.current.dispose();
  }, []);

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
      <div className="view-buttons">
        <button onClick={() => viewer.current.resetView()} title="Reset camera">⟲ Overview</button>
        <button onClick={() => viewer.current.topView()} title="Look straight down">▣ Top</button>
        <button onClick={() => viewer.current.streetView()} title="Stand in front of the building at eye level; click again for the next corner">🧍 Street</button>
        <button className={walking ? 'active' : ''} onClick={() => viewer.current.setWalk(!walking)} title="First-person walk-through">🚶 Walk</button>
      </div>
      {walking && <div className="walk-help">W A S D to move · mouse to look · Shift to run · Esc to stop</div>}
      {!walking && <div className="orbit-help">Drag to rotate · right-drag to pan · scroll to zoom</div>}
    </div>
  );
});

export default Viewer3DView;
