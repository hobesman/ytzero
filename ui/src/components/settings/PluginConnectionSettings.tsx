import { AiChatSavedChatsSettings } from "./AiChatSavedChatsSettings";
import { AiChatModesSettings } from "./AiChatModesSettings";
import { AiChatSettings } from "./AiChatSettings";
import { TubeArchivistSettings } from "./TubeArchivistSettings";

/** Connection card for plugins that talk to another server on the network. */
export default function PluginConnectionSettings({ pluginId, canManage }: { pluginId: string; canManage: boolean }) {
  if (pluginId === "tubearchivist") return <TubeArchivistSettings canManage={canManage} />;
  if (pluginId === "aichat") return <><AiChatSettings canManage={canManage} /><AiChatModesSettings canManage={canManage} />{canManage && <AiChatSavedChatsSettings />}</>;
  return null;
}
