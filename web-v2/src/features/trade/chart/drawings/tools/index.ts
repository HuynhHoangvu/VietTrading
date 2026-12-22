import type { DrawingToolModule } from "../types";
import { channel } from "./channel";
import { fibonacci } from "./fibonacci";
import { horizontal } from "./horizontal";
import { longPosition } from "./long-position";
import { measure } from "./measure";
import { rectangle } from "./rectangle";
import { shortPosition } from "./short-position";
import { text } from "./text";
import { trend } from "./trend";
import { vertical } from "./vertical";

/** Thêm công cụ mới: tạo `tools/<id>.ts` rồi thêm MỘT dòng vào danh sách này. Test, thanh công cụ và lớp vẽ tự nhận. */
export const TOOLS: DrawingToolModule[] = [horizontal, vertical, trend, rectangle, fibonacci, measure, channel, text, longPosition, shortPosition];
