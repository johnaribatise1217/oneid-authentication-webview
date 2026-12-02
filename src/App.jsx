import { useEffect, useRef, useState } from "react";
import faceIO from "@faceio/fiojs";
import { sendToNative } from "./messages";
import "./app.css";

const appId = import.meta.env.VITE_FACEIO_APP_ID;
const faceioScriptUrl = "https://cdn.faceio.net/fio.js";

function waitForFaceioWidget() {
  // On a subsequent mount, fio.js may already be loaded and fiojs already has
  // its internal instance. In that case a `load` event will not fire again.
  if (typeof window.faceIO === "function") {
    return Promise.resolve();
  }

  const script = Array.from(document.scripts).find(
    (element) => element.src === faceioScriptUrl,
  );

  if (!script) {
    return Promise.reject(new Error("The FaceIO SDK script was not added."));
  }

  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      reject(new Error("The FaceIO SDK did not finish loading."));
    }, 15_000);

    const finish = (callback) => {
      window.clearTimeout(timeout);
      callback();
    };

    // fiojs registers its own load listener when it creates this script. This
    // listener runs afterwards, so the wrapper's internal SDK instance exists
    // before we let the user start authentication.
    script.addEventListener(
      "load",
      () => finish(() => window.requestAnimationFrame(resolve)),
      { once: true },
    );
    script.addEventListener(
      "error",
      () => finish(() => reject(new Error("The FaceIO SDK failed to load."))),
      { once: true },
    );
  });
}

function errorMessage(errorCode, faceio) {
  const codes = faceio.fetchAllErrorCodes();

  const messages = new Map([
    [
      codes.PERMISSION_REFUSED,
      "Camera access was denied. Enable it and try again.",
    ],
    [
      codes.NO_FACES_DETECTED,
      "No face was detected. Look at the camera and try again.",
    ],
    [codes.UNRECOGNIZED_FACE, "This face is not enrolled on OneID."],
    [codes.MANY_FACES, "More than one face was detected. Continue alone."],
    [
      codes.PAD_ATTACK,
      "Face verification could not confirm a live person. Please try again.",
    ],
    [codes.WRONG_PIN_CODE, "The FaceIO PIN entered was incorrect."],
    [
      codes.PROCESSING_ERR,
      "Face verification could not be processed. Please try again.",
    ],
    [
      codes.UNAUTHORIZED,
      "Face verification is not authorised for this application.",
    ],
    [
      codes.SESSION_EXPIRED,
      "The face verification session expired. Please try again.",
    ],
    [codes.TIMEOUT, "Face verification timed out. Please try again."],
    [codes.TOO_MANY_REQUESTS, "Too many attempts. Please wait and try again."],
    [codes.EMPTY_ORIGIN, "The verification page has no valid origin."],
    [
      codes.FORBIDDEN_ORIGIN,
      "This verification page is not authorised in FaceIO.",
    ],
    [codes.FORBIDDEN_COUNTRY, "FaceIO is not available from this location."],
    [
      codes.SESSION_IN_PROGRESS,
      "A verification session is already in progress.",
    ],
    [codes.ABORTED_BY_USER, "Face verification was cancelled."],
    [codes.NETWORK_IO, "A network error occurred while connecting to FaceIO."],
    [
      codes.UI_NOT_READY,
      "Face verification is still initializing. Please try again.",
    ],
  ]);

  return (
    messages.get(errorCode) ??
    "Face verification could not be completed. Please try again."
  );
}

export default function App() {
  const faceioRef = useRef(null);
  const inProgressRef = useRef(false);

  const [phase, setPhase] = useState("starting");
  const [error, setError] = useState(null);

  useEffect(() => {
    let isCurrent = true;

    if (!appId) {
      setError("FaceIO is not configured for this environment.");
      setPhase("failed");
      return;
    }

    async function initialize() {
      try {
        // fiojs injects fio.js asynchronously. Do not expose the start button
        // until its internal SDK instance is ready to receive authenticate().
        faceioRef.current = new faceIO(appId);
        await waitForFaceioWidget();

        if (isCurrent) {
          setPhase("ready");
        }
      } catch (initializationError) {
        console.error("[FACEIO] Initialization error:", initializationError);

        if (isCurrent) {
          setError("Face verification could not be initialized.");
          setPhase("failed");
        }
      }
    }

    initialize();

    return () => {
      isCurrent = false;
    };
  }, []);

  async function startAuthentication() {
    if (!faceioRef.current || inProgressRef.current) {
      return;
    }

    inProgressRef.current = true;
    setError(null);
    setPhase("authenticating");

    try {
      // No manual getUserMedia() pre-check.
      // FACEIO handles camera access itself.
      const userData = await faceioRef.current.authenticate({
        locale: "auto",
      });

      setPhase("completed");

      sendToNative({
        type: "FACEIO_AUTHENTICATION_COMPLETED",
        succeed: true,
        data: userData,
        message: "Face authenticated successfully.",
      });
    } catch (errorCode) {
      console.error("[FACEIO] Authentication rejected:", {
        code: errorCode,
        type: typeof errorCode,
        message: errorCode?.message,
      });

      const normalizedCode =
        typeof errorCode === "number"
          ? errorCode
          : typeof errorCode === "string" &&
              errorCode.trim() !== "" &&
              Number.isFinite(Number(errorCode))
            ? Number(errorCode)
            : null;

      const message =
        normalizedCode !== null
          ? errorMessage(normalizedCode, faceioRef.current)
          : errorCode?.message ||
            "Face verification could not be started. Please try again.";

      setError(message);
      setPhase("failed");

      sendToNative({
        type: "FACEIO_AUTHENTICATION_FAILED",
        succeed: false,
        data: null,
        message,
      });
    } finally {
      inProgressRef.current = false;
    }
  }

  function tryAgain() {
    // Reset the widget and its session.
    window.location.reload();
  }

  // Once authentication begins, FACEIO owns the screen.
  if (phase === "authenticating") {
    return <main className="faceio-stage" aria-busy="true" />;
  }

  return (
    <main className="page-shell">
      <section className="authentication-card" aria-live="polite">
        <span className="eyebrow">ONEID</span>
        <h1>Confirm Face ID</h1>

        {phase === "starting" && (
          <>
            <div className="spinner" aria-hidden="true" />
            <p>Preparing secure face verification...</p>
          </>
        )}

        {phase === "ready" && (
          <>
            <p>
              Verify your identity using your enrolled face. You may also be
              asked to enter your FaceIO PIN.
            </p>

            <button type="button" onClick={startAuthentication}>
              Start Face ID Authentication
            </button>
          </>
        )}

        {phase === "completed" && <p>Face verified. Returning to the app...</p>}

        {phase === "failed" && (
          <>
            <p className="error">{error}</p>

            {appId && (
              <button type="button" onClick={tryAgain}>
                Try again
              </button>
            )}
          </>
        )}
      </section>
    </main>
  );
}
