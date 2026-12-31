import { useState, useEffect } from "react";
function ProgressBar({ loading }) {
  const [progress, setProgress] = useState(0);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    let timer;
    if (loading) {
      setVisible(true);
      setProgress(0);
      const advance = () => {
        setProgress((prev) => {
          if (prev < 30) return prev + 15;
          if (prev < 60) return prev + 8;
          if (prev < 80) return prev + 4;
          if (prev < 90) return prev + 1;
          return prev;
        });
        timer = setTimeout(advance, 200);
      };
      timer = setTimeout(advance, 100);
    } else {
      setProgress(100);
      const hideTimer = setTimeout(() => {
        setVisible(false);
        setProgress(0);
      }, 400);
      return () => clearTimeout(hideTimer);
    }
    return () => clearTimeout(timer);
  }, [loading]);
  if (!visible) return null;
  return (
    <div className="cv-progress" aria-hidden="true">
      <div style={{ width: `${progress}%` }} />
    </div>
  );
}
export default ProgressBar;
