import { useCallback, useEffect, useState } from "react";

/** Current hash route: "#/recording/5" becomes { name: "recording", id: "5" }. */
export function useRoute() {
  const read = () => {
    const [name = "", id = ""] = window.location.hash.replace(/^#\/?/, "").split("/");
    return { name: name || "recordings", id };
  };
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const onChange = () => setRoute(read());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}

export function go(path) {
  window.location.hash = `#/${path}`;
}

/**
 * Load data when `deps` change. Returns { data, error, loading, reload }.
 * `load` is read through a ref-free closure on purpose: pass stable inputs in `deps`.
 */
export function useLoad(load, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(load, deps);

  useEffect(() => {
    let alive = true;
    run()
      .then((data) => alive && setState({ data, error: null, loading: false }))
      .catch((error) => alive && setState((s) => ({ data: s.data, error, loading: false })));
    return () => {
      alive = false;
    };
  }, [run, tick]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { ...state, reload };
}
