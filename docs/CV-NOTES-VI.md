# Ghi chú để đưa SceneScout vào CV và phỏng vấn

File này dành cho bạn, không phải cho người dùng app. Số liệu hiệu quả (1 → 5 clip/ngày) là số thật của công ty;
nếu đổi số, chỉ dùng số đo được, nhà tuyển dụng hay hỏi lại chi tiết.

## Dòng mô tả dự án (tiếng Anh, dán vào CV)

**SceneScout** — desktop app that turns a documentary narration script into a picture-by-picture shot list and an
editable video timeline. *Python, FastAPI, SQLite, vanilla JS, ffmpeg, PyInstaller, GitHub Actions.*

- Built a local-first desktop app (FastAPI + SQLite + vanilla JS, packaged for macOS and Windows) that splits an
  SRT script into 4–8 s shots, writes search keywords with AI and searches 6 image/video sources in parallel.
- Designed a fault-tolerant AI layer over 9 LLM providers: ordered fallback, salvage of truncated JSON, per-row
  retries in smaller batches and an offline fallback, so a long job never fails as a whole.
- Added pre-export checks (copyright risk, duplicates, low resolution, Creative Commons terms) and a project
  analytics view (coverage, shot length, sources, licenses, AI usage).
- Generated frame-accurate MP4, FCPXML and Premiere XML timelines from absolute SRT times (no drift over 30+ minutes).
- Raised the production team's output from 1 to 5 compilation-footage videos per day (5×) by automating footage
  search and narration-synced timeline assembly.

Chọn 3–4 gạch đầu dòng hợp với vị trí ứng tuyển:

| Vị trí | Nhấn mạnh |
|---|---|
| Backend / Python | Lớp AI chịu lỗi, job nền, SQLite FTS5, test + CI 3 hệ điều hành |
| Full-stack | Cả server lẫn giao diện không framework, song ngữ, đóng gói app desktop |
| AI / LLM engineer | Chuỗi fallback 9 nhà cung cấp, cứu JSON hỏng, chế độ chat không cần API, quy tắc prompt chỉnh được |
| Data / analytics | Màn hình thống kê, phân loại giấy phép, kiểm tra trước khi xuất |
| Video / media tech | Timeline không trôi khung hình, FCPXML/Premiere XML, ffmpeg |

## Câu hỏi phỏng vấn hay gặp và ý để trả lời

1. **"Vì sao không dùng React?"** — Người dùng là editor mở app bằng cách bấm đúp; không có bước build thì ít lỗi
   cài đặt hơn. Giao diện ~800 dòng, quản lý trạng thái bằng một object `S` là đủ. Nếu app lớn gấp vài lần thì sẽ
   cân nhắc framework.
2. **"AI trả về sai thì sao?"** — Xem `ai.py`: cứu từng dòng JSON hoàn chỉnh, hỏi lại dòng thiếu theo lô nhỏ hơn,
   cuối cùng dùng chế độ offline cho dòng đó. Báo cáo cho biết dòng nào bị fallback.
3. **"Kiểm tra trước khi xuất làm sao biết ảnh mặc định?"** — Ảnh mặc định do giao diện tính từ kết quả đã tìm, nên
   client gửi kèm `defaults` giống hệt payload khi xuất. Server trả về mã lỗi + tham số, giao diện tự dịch.
4. **"Test thế nào?"** — `tests/`: tách dòng SRT, đại từ, mở rộng truy vấn, chuỗi fallback AI (giả lập lỗi 429),
   timeline không trôi (300 cảnh), kiểm tra trước khi xuất, thống kê, API qua `TestClient`. CI chạy trên Linux,
   macOS, Windows với Python 3.10 và 3.12.
5. **"Nếu làm lại?"** — Ghi số liệu sử dụng ngay từ đầu (thời gian chọn mỗi cảnh) để chứng minh hiệu quả; tách
   `app.js` thành vài module ES khi nó lớn hơn.

## Việc nên làm để portfolio mạnh hơn

- [ ] Đưa repo lên GitHub (public), ghim lên trang cá nhân, thêm topic: `fastapi`, `llm`, `video-editing`.
- [ ] Quay GIF 20–30 giây: nạp SRT → chọn ảnh bằng phím 1–5 → mở Thống kê → Xuất. Đặt ở đầu README.
- [x] Điền số liệu thật vào `docs/CASE_STUDY.md` (1 → 5 clip/ngày).
- [ ] Tạo Release `v3.1.0` để GitHub Actions build sẵn file .dmg / .zip, người xem tải thử được.
