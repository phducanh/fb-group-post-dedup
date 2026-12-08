'use strict';

// Bộ quy tắc phân loại hàng gửi cho AI khi gom lịch sử giá. Đây là bản mặc định; người dùng sửa ngay
// trong Cài đặt → AI (bản sửa lưu ở khoá auctionAiRules và thay hẳn bản này).
(function (root) {
  const DEFAULT_RULES = `A. NGUYÊN TẮC
1. Chỉ coi là cùng món khi đúng cả dòng sản phẩm, nhân vật hoặc con vật, phiên bản và cỡ. Không chắc thì để trống tên món; thà bỏ sót còn hơn gộp sai vì làm sai giá.
2. Không ép một món vào loại đã có chỉ vì tên gần giống. Khác con vật, khác nhân vật là khác loại.
3. Bộ phận lẻ không phải nguyên con: thân, đầu, mũ, mũi, đuôi, tay, chân, vũ khí, phụ kiện bán riêng phải ghi đúng ở "bộ phận".
4. Hàng fake, rep, custom, xưởng ngoài (JK, JT...) khác hàng real chính hãng.
5. Bản Nhật, bản Hàn, bản Trung khác nhau. Chỉ ghi bản khi bài viết hoặc ảnh thể hiện rõ.
6. Số vol, số tập, chiều cao khác nhau là món khác nhau (vol 1 khác vol 2, Gogeta 53cm khác Gogeta thường). Ghi các số này vào tên món.
7. Với figure, tên dòng là một phần của tên món (Grandista, Banpresto, Ichiban Kuji...).
8. Để trống tên món khi: lô nhiều món khác nhau, "như ảnh" mà không rõ gì, "không biết tên", tên quá chung ("Gundam", "Fig nữ", "set đồ chơi").

9. Con vật, nhân vật hay robot không có trong danh sách ở dưới thì giữ đúng tên người bán ghi (vd. "DX Kong"), không đổi sang con khác.

B. CÁCH NGƯỜI BÁN VIẾT
- Hay chèn dấu chấm hoặc bỏ chữ để né kiểm duyệt: "c.á" = cá, "c.ọp" = cọp, "h.ươu" = hươu, "hiu" = hươu, "ưu" = hươu, "ưu ao cổ" = hươu cao cổ.
- "jav", "zin Nhật", "hàng Nhật" = bản Nhật.
- "DX" = đồ chơi robot bản DX, thường là Super Sentai.
- "2nd" = đã qua sử dụng; "new", "nobox", "full box" chỉ là tình trạng, không phải món khác.

Giải mã viết lái, viết lệch, viết tắt (làm trước khi kết luận là không rõ):
- Bỏ phụ âm đầu: "ê" = tê, "ưu" = hươu, "oi" = voi. "Gao Ê" và "Gao Tê" là cùng một món.
- Chèn dấu chấm, cách, gạch giữa chữ: "t.ê" = tê, "v.oi" = voi, "tr.âu" = trâu.
- Đổi chữ đồng âm hoặc gần âm (z = v hoặc d, y = i): "zoi" = voi, "chym" = chim, "hiu" = hươu.
- Bỏ dấu hoặc sai dấu: "soi" = sói, "bang" = bàng.
- Viết tắt hoặc cắt cụt tên tiếng Anh: "ligator" = alligator, "madillo" = armadillo.
- Cách đọc: ghép lại chữ gốc, đối chiếu tên các con trong dòng đang bán và ảnh. Chỉ có một con khớp thì dùng tên chuẩn của con đó, không tạo loại mới theo chữ viết lái. Khớp từ hai con trở lên mà ảnh không phân biệt được thì để trống.

C. ROBOT GAORANGER (viết tên món dạng "DX Gao <tên tiếng Anh>")
Chỉ dùng mục này cho món Gaoranger. "Cuồng phong" là dòng Hurricaneger (Siêu nhân Cuồng Phong), không phải Gaoranger: "cá heo cuồng phong", "chim đỏ cuồng phong" viết dạng "DX Hurricaneger <con vật ghi trong bài>". Dòng khác (Gosei, Deka, Kamen Rider...) cũng giữ đúng dòng đó.
- sư tử = Gao Lion
- đại bàng, bàng = Gao Eagle
- cá mập, shark = Gao Shark
- cá mập cưa, sawshark = Gao Sawshark (khác Gao Shark)
- búa, cá mập búa = Gao Hammerhead (khác Gao Shark)
- trâu, bò rừng, bison = Gao Bison
- cọp, hổ, tiger = Gao Tiger
- voi = Gao Elephant
- hươu cao cổ, cẩu, cần cẩu = Gao Giraffe
- hươu, nai, deer = Gao Deer (khác hươu cao cổ)
- tê giác, tê, ê, rhino = Gao Rhino
- tê tê, armadillo = Gao Armadillo (khác tê giác; chỉ khi ghi đủ hai chữ "tê tê" hoặc tên tiếng Anh)
- sói, wolf = Gao Wolf
- sấu, cá sấu, ligator, alligator = Gao Alligator
- gấu = Gao Bear; gấu trắng, polar = Gao Polar

D. DÙNG ẢNH
- Dùng ảnh để nhận ra món khi chữ mơ hồ hoặc viết lái, và để biết là nguyên con hay bộ phận lẻ.
- Ảnh thấy rõ khác tên người bán ghi (ghi nguyên con nhưng chỉ có cái đuôi) thì theo ảnh.
- Ảnh mờ, chụp nhiều món một lúc hoặc không rõ thì theo chữ.`;

  // Giới hạn để bản người dùng sửa không làm yêu cầu phình quá lớn.
  const MAX_RULES_LENGTH = 8000;

  const api = { DEFAULT_RULES, MAX_RULES_LENGTH };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.AuctionAiRules = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
