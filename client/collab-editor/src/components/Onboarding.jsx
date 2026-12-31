import { useState } from "react";
import { useNavigate } from "react-router-dom";
import Button from "./ui/Button";
import Dialog from "./ui/Dialog";
import { IconDocs, IconPencil, IconUsers } from "./Icons";

const STEPS = [
  {
    title: "Welcome to Converge",
    description: "Create, edit, and collaborate on documents in real time. Let's show you around.",
    Icon: IconPencil,
    primaryAction: "Get started",
    skipLabel: "Skip tour",
  },
  {
    title: "Create your first document",
    description:
      "Press New document, then choose a template or start blank. What you type is saved by itself.",
    Icon: IconDocs,
    primaryAction: "Create a document",
    skipLabel: "Skip",
  },
  {
    title: "Invite collaborators",
    description:
      "Open a document and press Share to invite people by email. You see each other's changes as you type.",
    Icon: IconUsers,
    primaryAction: "Go to dashboard",
    skipLabel: "Skip",
  },
];

function Onboarding({ onComplete }) {
  const [current, setCurrent] = useState(0);
  const navigate = useNavigate();
  const { title, description, Icon, primaryAction, skipLabel } = STEPS[current];

  const finish = (to) => {
    onComplete();
    navigate(to);
  };
  const next = () => {
    if (current === 1) finish("/dashboard?new=1");
    else if (current === STEPS.length - 1) finish("/dashboard");
    else setCurrent(current + 1);
  };

  return (
    <Dialog
      size="sm"
      title={title}
      closeLabel="Skip the tour"
      onClose={() => finish("/dashboard")}
      footer={
        <>
          <Button variant="ghost" onClick={() => finish("/dashboard")}>
            {skipLabel}
          </Button>
          <Button data-autofocus onClick={next}>
            {primaryAction}
          </Button>
        </>
      }
    >
      <div className="cv-tour">
        <span className="cv-state-icon">
          <Icon width={28} height={28} />
        </span>
        <p>{description}</p>
        <ol className="cv-steps" aria-label={`Step ${current + 1} of ${STEPS.length}`}>
          {STEPS.map((step, index) => (
            <li key={step.title} aria-current={index === current ? "step" : undefined} />
          ))}
        </ol>
      </div>
    </Dialog>
  );
}

export default Onboarding;
