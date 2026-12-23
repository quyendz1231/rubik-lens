# RubikLens — Giải Rubik 3D (PWA)

Ứng dụng Web (PWA) hỗ trợ quét 6 mặt Rubik 3x3 bằng camera, nhận diện màu thích ứng theo 6 ô tâm trong không gian màu CIE LAB, giải tối ưu bằng thuật toán **Kociemba** (~18–22 bước) và hướng dẫn xoay từng bước bằng **3D Three.js**.

## Tính năng chính
- **Quét 6 mặt qua Camera**: Khung ngắm lưới 3x3 có chỉ dẫn hướng cầm, tự cân chỉnh ánh sáng theo 6 tâm thực tế + chạm 1 phát sửa màu lệch.
- **Tô màu & kiểm tra lỗi**: Tự phát hiện thiếu/dư màu, lỗi xoay góc (Corner Twist), lật cạnh (Edge Flip) và Parity.
- **Hướng dẫn xoay 3D**: Mũi tên 3D chỉ rõ mặt & chiều xoay, nút *Lùi / Tự chạy / Tiếp / Lặp lại bước*, tùy chỉnh 3 tốc độ.
- **PWA cho iPhone**: Cài thẳng ra màn hình chính từ Safari, chạy toàn màn hình và hoạt động offline.

## Chạy local
```bash
npm install
npm run dev
```

## Deploy nhanh (Vercel / Cloudflare Pages)
- **Build command**: `npm run build`
- **Output directory**: `dist`
- Mở link `https://...` trên Safari iPhone → **Chia sẻ → Thêm vào Màn hình chính**.
