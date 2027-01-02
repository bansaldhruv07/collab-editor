import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import folderService from "../services/folderService";
import { useAuth } from "./AuthContext";

const FoldersContext = createContext(null);

/** The signed-in person's folders, shared by the sidebar, the dashboard and the "move to" dialog. */
export function FoldersProvider({ children }) {
  const { user } = useAuth();
  const userId = user?._id ?? null;
  const [state, setState] = useState({ owner: null, folders: [], status: "idle" });
  const wanted = useRef(false);
  const current = useRef(userId);
  current.current = userId;
  // Whose folders were last asked for, so that a page load asks once.
  const asked = useRef(null);

  const reload = useCallback(async () => {
    const owner = current.current;
    if (!owner) return;
    asked.current = owner;
    try {
      const folders = await folderService.list();
      // Somebody else may have signed in meanwhile.
      if (current.current === owner) setState({ owner, folders, status: "ready" });
    } catch {
      if (current.current === owner) {
        setState((s) => ({ owner, folders: s.owner === owner ? s.folders : [], status: "error" }));
      }
    }
  }, []);

  /** Called by whoever shows folders, so that pages without them make no request. */
  const need = useCallback(() => {
    if (wanted.current) return;
    wanted.current = true;
    reload();
  }, [reload]);

  useEffect(() => {
    if (!userId) asked.current = null;
    else if (wanted.current && asked.current !== userId) reload();
  }, [userId, reload]);

  const value = useMemo(() => {
    const mine = state.owner === userId;
    return {
      folders: mine ? state.folders : [],
      status: mine ? state.status : "idle",
      need,
      reload,
      create: async (name, parent) => {
        const folder = await folderService.create(name, parent);
        await reload();
        return folder;
      },
      update: async (id, changes) => {
        await folderService.update(id, changes);
        await reload();
      },
      /** `leave` runs once the folder is gone and before the list changes, to move off its page. */
      remove: async (id, leave) => {
        await folderService.remove(id);
        leave?.();
        await reload();
      },
    };
  }, [state, userId, need, reload]);

  return <FoldersContext.Provider value={value}>{children}</FoldersContext.Provider>;
}

export function useFolders() {
  const context = useContext(FoldersContext);
  const need = context?.need;
  useEffect(() => need?.(), [need]);
  return context;
}
