import React, { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Edit,
  Trash2,
  Edit2,
  Check,
  X,
  PanelLeftClose,
  Search,
  LayoutGrid,
  BookOpen,
  ClipboardCheck,
  CheckSquare
} from 'lucide-react';
import { PrismStarMark } from './ChatHeader';
import { resolveStudentIdentity } from './chatStateUtils';

const QUICK_NAV_ITEMS = [
  { label: 'Dashboard', path: '/student/dashboard', icon: LayoutGrid },
  { label: 'Study materials', path: '/student/materials', icon: BookOpen },
  { label: 'My exams', path: '/student/exams', icon: ClipboardCheck },
  { label: 'Study tasks', path: '/student/tasks', icon: CheckSquare }
];

export default function AISidebar({
  isOpen,
  onToggleSidebar,
  conversations = [],
  activeConversationId,
  onSelectConversation,
  onNewChat,
  onRenameConversation,
  onDeleteConversation,
  loading,
  historyError,
  student
}) {
  const navigate = useNavigate();
  const [editingId, setEditingId] = useState(null);
  const [editTitle, setEditTitle] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const { fullName, initial } = resolveStudentIdentity(student);

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((conv) =>
      String(conv.title || 'Untitled doubt').toLowerCase().includes(q)
    );
  }, [conversations, searchQuery]);

  const handleStartRename = (conv, e) => {
    e.stopPropagation();
    setConfirmDeleteId(null);
    setEditingId(conv.id);
    setEditTitle(conv.title || '');
  };

  const handleSaveRename = (convId, e) => {
    e.preventDefault();
    if (editTitle.trim()) {
      onRenameConversation(convId, editTitle.trim());
    }
    setEditingId(null);
  };

  const handleConfirmDelete = (convId, e) => {
    e.stopPropagation();
    setConfirmDeleteId(null);
    onDeleteConversation(convId);
  };

  const handleToggleSearch = () => {
    setShowSearch((prev) => {
      if (prev) setSearchQuery('');
      return !prev;
    });
  };

  return (
    <>
      {/* Mobile Backdrop */}
      {isOpen && (
        <div
          onClick={onToggleSidebar}
          aria-hidden="true"
          className="fixed inset-0 bg-black/70 backdrop-blur-[2px] z-40 lg:hidden"
        />
      )}

      {/* Collapsible Dark Navigation Sidebar */}
      <aside
        aria-label="Conversation history and navigation"
        className={`aegis-ai-chat-sidebar fixed top-0 bottom-0 left-0 z-50 w-[264px] bg-[#141518] border-r border-white/[0.06] flex flex-col transition-transform duration-200 ease-out shadow-2xl lg:shadow-none ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Top Row: Brand Left, Search + Collapse Right */}
        <div className="h-14 px-3.5 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 pl-1">
            <PrismStarMark className="w-5 h-5" />
            <span className="font-medium text-[#ECEEF2] text-[15px] tracking-tight">
              HRTA AI
            </span>
          </div>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={handleToggleSearch}
              aria-label={showSearch ? 'Close chat search' : 'Search recent chats'}
              aria-expanded={showSearch}
              className={`h-9 w-9 rounded-full transition-colors cursor-pointer flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8AB4F8] ${
                showSearch
                  ? 'bg-white/[0.1] text-white'
                  : 'text-[#A8B0BC] hover:text-white hover:bg-white/[0.07]'
              }`}
            >
              <Search className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onToggleSidebar}
              aria-label="Collapse chat history sidebar"
              className="h-9 w-9 rounded-full text-[#A8B0BC] hover:text-white hover:bg-white/[0.07] transition-colors cursor-pointer flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8AB4F8]"
            >
              <PanelLeftClose className="w-[18px] h-[18px]" />
            </button>
          </div>
        </div>

        {/* Inline Search Input (toggled by real Search icon) */}
        {showSearch && (
          <div className="px-3 pb-2.5 shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#8D96A5] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search conversations..."
                aria-label="Search recent conversations"
                autoFocus
                className="w-full h-9 pl-8 pr-3 rounded-full bg-[#0C0D10] border border-white/[0.09] text-xs text-[#ECEEF2] placeholder-[#8D96A5] focus:outline-none focus:border-[#7CA8FF]/55"
              />
            </div>
          </div>
        )}

        {/* Primary Action: New Chat + Real Portal Quick Links */}
        <div className="px-2.5 pt-1 pb-2 space-y-0.5 shrink-0">
          <button
            type="button"
            onClick={onNewChat}
            disabled={loading}
            className="w-full min-h-[38px] bg-white/[0.06] hover:bg-white/[0.11] text-[#ECEEF2] hover:text-white px-3 rounded-full transition-colors cursor-pointer flex items-center gap-3 text-[13px] font-medium disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8AB4F8]"
          >
            <Edit className="w-4 h-4 text-[#C4CBD6]" />
            <span>New chat</span>
          </button>

          <nav aria-label="Student workspace shortcuts" className="pt-1.5 space-y-0.5">
            {QUICK_NAV_ITEMS.map(({ label, path, icon: Icon }) => (
              <button
                key={path}
                type="button"
                onClick={() => navigate(path)}
                className="w-full min-h-[36px] px-3 rounded-full text-[#C4CBD6] hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer flex items-center gap-3 text-[13px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8AB4F8]"
              >
                <Icon className="w-4 h-4 text-[#8D96A5] shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            ))}
          </nav>
        </div>

        {/* Hairline Section Separator */}
        <div className="mx-3.5 my-1 border-t border-white/[0.06]" />

        {/* Recent Conversations Section */}
        <div className="flex-1 overflow-y-auto px-2.5 py-1.5 space-y-0.5 custom-scrollbar">
          <div className="px-3 py-1.5 flex items-center justify-between">
            <span className="text-xs font-medium text-[#8D96A5]">All chats</span>
            {conversations.length > 0 && (
              <span className="text-[11px] font-mono text-[#68707E] tabular-nums">
                {conversations.length}
              </span>
            )}
          </div>

          {historyError ? (
            <div className="py-5 px-3 text-amber-300/90 text-xs leading-relaxed">
              {historyError}
            </div>
          ) : conversations.length === 0 ? (
            <div className="py-6 text-[#7B8392] text-xs px-3 leading-relaxed">
              No saved chats yet. Ask a doubt to start a thread.
            </div>
          ) : filteredConversations.length === 0 ? (
            <div className="py-5 text-[#7B8392] text-xs px-3">
              No chats match “{searchQuery.trim()}”.
            </div>
          ) : (
            filteredConversations.map((conv) => {
              const isActive = conv.id === activeConversationId;
              const isEditing = editingId === conv.id;
              const isConfirmingDelete = confirmDeleteId === conv.id;
              const threadTitle = conv.title || 'Untitled doubt';

              return (
                <div
                  key={conv.id}
                  className={`group relative flex items-center justify-between rounded-full text-[13px] transition-colors ${
                    isActive
                      ? 'bg-[#1D2D4D]/75 text-white font-medium'
                      : 'text-[#C4CBD6] hover:bg-white/[0.06] hover:text-white'
                  }`}
                >
                  {isEditing ? (
                    <form
                      onSubmit={(e) => handleSaveRename(conv.id, e)}
                      className="flex items-center gap-1 w-full px-2.5 py-1.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        aria-label={`Rename conversation ${threadTitle}`}
                        autoFocus
                        className="bg-[#0C0D10] border border-[#7CA8FF]/55 rounded-lg px-2 py-1 text-xs text-white focus:outline-none flex-1 min-w-0"
                      />
                      <button
                        type="submit"
                        aria-label="Save conversation name"
                        className="h-7 w-7 rounded-full flex items-center justify-center text-emerald-400 hover:bg-white/10 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        aria-label="Cancel rename"
                        className="h-7 w-7 rounded-full flex items-center justify-center text-[#8D96A5] hover:text-white hover:bg-white/10 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </form>
                  ) : isConfirmingDelete ? (
                    <div className="flex items-center justify-between gap-2 w-full px-3 py-1.5 bg-rose-950/55 border border-rose-500/30 rounded-full">
                      <span className="text-xs text-rose-200 truncate">Delete?</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => handleConfirmDelete(conv.id, e)}
                          aria-label={`Confirm delete ${threadTitle}`}
                          className="px-2 py-0.5 rounded-full bg-rose-500/85 hover:bg-rose-500 text-white text-[11px] font-medium cursor-pointer"
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmDeleteId(null);
                          }}
                          aria-label="Cancel delete"
                          className="px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/15 text-[#ECEEF2] text-[11px] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => onSelectConversation(conv.id)}
                        className="flex items-center truncate flex-1 text-left px-3 py-2 cursor-pointer min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8AB4F8] rounded-full"
                      >
                        <span className="truncate">{threadTitle}</span>
                      </button>

                      {/* Hover / Focus Actions: Rename & Inline Delete */}
                      <div className="flex items-center gap-0.5 pr-1.5 shrink-0 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
                        <button
                          type="button"
                          onClick={(e) => handleStartRename(conv, e)}
                          aria-label={`Rename ${threadTitle}`}
                          className="h-7 w-7 rounded-full flex items-center justify-center text-[#8D96A5] hover:text-[#7CA8FF] hover:bg-white/10 transition-colors cursor-pointer"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingId(null);
                            setConfirmDeleteId(conv.id);
                          }}
                          aria-label={`Delete ${threadTitle}`}
                          className="h-7 w-7 rounded-full flex items-center justify-center text-[#8D96A5] hover:text-rose-400 hover:bg-white/10 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Bottom Student Identity Strip (Clean, Zero Dead Icons) */}
        <div className="p-3 border-t border-white/[0.06] shrink-0">
          <div className="flex items-center gap-2.5 px-2 py-1">
            <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-[#2563EB] via-[#4F46E5] to-[#10B981] text-white font-semibold text-xs flex items-center justify-center shrink-0">
              {initial}
            </div>
            <div className="min-w-0 leading-tight">
              <div className="text-[13px] font-medium text-[#ECEEF2] truncate">
                {fullName}
              </div>
              <div className="text-[11px] text-[#8D96A5] truncate">
                Student
              </div>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
