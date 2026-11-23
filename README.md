# 🐰 Bẫy Thỏ — webgame nhiều người chơi

Bản số hoá trò **Bẫy Thỏ (Funny Bunny)**: đồi cỏ có những nắp bẫy, củ cà rốt xoay trên đỉnh,
mỗi người 4 chú thỏ. **Mỗi thiết bị là một người chơi**, 2–4 người, chơi cùng một wifi.

- Điện thoại quét mã QR trong phòng là vào chơi, không cần cài app.
- Server chạy trên máy tính của bạn (`node server.js`), dữ liệu nằm trong bộ nhớ, không cần database.

## Chạy

```bash
npm install        # chỉ cần lần đầu (phụ thuộc duy nhất: ws)
npm start
```

Mặc định cổng **4321** (đổi bằng biến môi trường `PORT`, ví dụ `PORT=5000 npm start`).
Cửa sổ console in ra địa chỉ, ví dụ:

```
  Máy này:    http://localhost:4321
  Điện thoại: http://192.168.1.20:4321
```

Mở `http://localhost:4321` trên máy tính → **Tạo phòng mới** → đưa mã QR cho mọi người quét
(hoặc nhập mã 4 ký tự). Đủ 2 người là bấm **Bắt đầu**.

> Điện thoại phải dùng **cùng wifi** với máy tính. Nếu điện thoại không mở được, kiểm tra
> Windows Firewall đang chặn Node.js ở mạng riêng (Private) — cho phép là xong.

## Luật chơi

| Thành phần | |
| --- | --- |
| Bàn cờ | 24 ô uốn lượn từ chân đồi lên đỉnh, ô 24 có củ cà rốt |
| Bẫy | 7 ô có nắp (4, 7, 10, 13, 15, 18, 21). Cà rốt có 4 nấc, mỗi nấc mở vài nắp |
| Thỏ | 4 chú mỗi người, cùng xuất phát từ chuồng |
| Bài | 25 lá: đi 1 bước ×6, đi 2 ×7, đi 3 ×7, xoay cà rốt ×5. Rút chung một chồng, hết thì xào lại |

Một lượt:

1. Bấm **Rút bài**.
2. **Thẻ bước đi** → chọn 1 trong 4 chú thỏ của mình, cho tiến đúng số bước.
   Không được vượt quá cà rốt; nếu không chú nào đi được thì mất lượt.
3. **Thẻ xoay cà rốt** → cà rốt xoay một nấc: nắp nào mở ra thì thỏ đang đứng đó rơi xuống hố
   (của mình cũng rơi).

Rơi hố thì mất chú thỏ đó, vẫn đưa các chú còn lại chạy tiếp. Hết sạch 4 thỏ thì ngồi ngoài xem.
**Chú thỏ đầu tiên chạm ô cà rốt thắng.** Nếu chỉ còn một người có thỏ thì người đó thắng luôn;
cả làng rơi hết thì hoà.

Mẹo: đứng trên nắp đang đóng là an toàn *tạm thời*, nhưng nắp có thể mở ở lần xoay sau — thỏ càng
lâu ở lại giữa đường càng dễ mất.

## Cấu trúc

```
server.js            HTTP tĩnh + WebSocket, phòng, mã phòng, tự đánh thay người mất kết nối
lib/game.js          toàn bộ luật chơi (thuần, không phụ thuộc mạng) — có test
public/index.html    3 màn: vào phòng / phòng chờ / bàn cờ
public/app.js        kết nối WS, vẽ bàn cờ, diễn hoạt thỏ rơi, chọn thỏ
public/style.css     giao diện dọc cho điện thoại
test/game.test.js    12 test cho luật chơi (node --test)
scripts/smoke.js     2 client WebSocket chơi trọn một ván (kiểm tra server)
scripts/smoke-room.js kiểm tra luật phòng: chặn sai lượt, chặn người lạ, chơi lại
scripts/qa.js         4 người chơi thật bằng Playwright: lỗi console, vào lại sau reload
scripts/sim*.js      mô phỏng cân bằng (tỉ lệ thắng bằng cà rốt, số lượt mỗi ván)
scripts/shots*.js    chụp màn hình bằng Playwright (cần playwright, không bắt buộc)
```

## Ghi chú kỹ thuật

- Server là nguồn chân lý: mọi nước đi được kiểm tra lại phía server, client chỉ hiển thị.
- Mất mạng / khoá màn hình vẫn vào lại được: token lưu trong `localStorage` theo mã phòng.
- Người chơi rớt mạng tới lượt sẽ được máy đánh thay sau 20 giây.
- Đổi cỡ chữ / xoay ngang: bàn cờ tự tính lại kích thước ô cho vừa màn hình.
- Muốn đổi độ khó: sửa `CONFIG` trong `lib/game.js` (`traps`, `openPerState`, `deck`) rồi chạy
  `node scripts/sim-final.js` để xem tỉ lệ thắng.
