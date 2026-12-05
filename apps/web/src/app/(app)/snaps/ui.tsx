import { Contact, FileText, NotebookPen, Receipt, Image as ImageIcon, type LucideIcon } from "lucide-react";
import type { SnapKind } from "@aide/db";

export const KIND_ICON: Record<SnapKind, LucideIcon> = { card: Contact, receipt: Receipt, letter: FileText, notes: NotebookPen, other: ImageIcon };
