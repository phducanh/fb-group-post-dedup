# Group Post Dedup

Chrome extension (Manifest V3), không liên kết với Meta/Facebook. Thu gọn/ẩn các bài viết trùng nội dung của cùng một người đăng ở nhiều nhóm trên Facebook feed (kể cả `https://web.facebook.com/?filter=all&sk=h_chr`).

## Cài đặt

1. Mở `chrome://extensions`, bật **Developer mode**.
2. **Load unpacked** → chọn thư mục này.
3. Mở/reload trang Facebook. Bài đầu tiên (trên cùng feed) được giữ; các bài sau trùng nội dung sẽ bị thu gọn kèm nút **Hiện bài**.

## Bảng điều khiển đấu giá của extension

Nút *Mở danh sách đấu giá* trong popup mở `dashboard.html`: cùng giao diện với app macOS/Android (`desktop/ui/`), gồm săn kèo rẻ, Gemini, Tôi đang đấu, bước giá, xem ảnh, diễn biến giá, đồng bộ GitHub, tải lại một bài, chặn người trả cao nhất, xuất CSV và báo cáo bài chưa đọc được. `dashboard.html` được sinh từ `desktop/ui/index.html` bằng `node scripts/build-dashboard.js` (đừng sửa tay; test báo lỗi nếu chưa sinh lại). `extension-app.js` dựng `desktopApp` cho Chrome: mở link bằng tab mới, menu chuột phải dựng bằng DOM, và ẩn phần chỉ app có (đăng nhập riêng, gửi bình luận tự động, Săn robo, sao lưu tự động).

## Tuỳ chọn (click icon extension)

- Bật/tắt lọc.
- Chỉ coi là trùng khi cùng người đăng (mặc định bật).
- Thu gọn (có nút Hiện bài) hoặc ẩn hoàn toàn.
- Độ giống tối thiểu (mặc định 85%).
- Hiện nút **Chặn** nhanh ở mỗi comment (mặc định bật).
- **Ghi nhật ký tài khoản đã chặn** (mặc định bật): xem lại ở mục *Tài khoản đã chặn* trong popup (20 mới nhất, tối đa 200 được giữ), có nút **Xóa nhật ký**. Chỉ lưu tên, link hồ sơ và ngày chặn trong máy.
- **Người đăng không bao giờ bị lọc**: mỗi dòng một tên (không phân biệt hoa thường, dấu). Cũng thêm được ngay từ nút **Luôn hiện người này** trên dòng "Bài trùng…".
- Popup hiện thêm **số bài trùng đã thu gọn hôm nay**. Số này cộng dồn theo từng lần mở trang nên reload trang có thể đếm lại cùng một bài.

## Cách hoạt động

- Mỗi bài top-level (`[role="article"]`, bỏ qua comment) được trích xuất: tác giả, nhóm, post id, nội dung.
- Nội dung được chuẩn hoá (bỏ dấu, link, ký tự đặc biệt) rồi so bằng overlap của các cụm 3 từ, nên bản bị cắt "Xem thêm" vẫn khớp.
- Bài render lại bởi Facebook (cùng post id + nhóm + tác giả) không bị tính là trùng với chính nó.
- Tin rao Marketplace đăng lại ở nhiều nhóm (cùng link `/marketplace/item/<id>`) và các lượt chia sẻ cùng một bài (cùng link tới bài gốc) được coi là trùng mà không cần so nội dung, kể cả khi do những người khác nhau chia sẻ (tuỳ chọn "chỉ cùng người đăng" không áp dụng cho trường hợp này).
- Hỗ trợ cả trang Feeds (`sk=h_chr`, không có `role="article"`, mỗi bài là một `div[data-virtualized]`) lẫn feed thường. Bài bị Facebook làm rỗng khi cuộn ra ngoài màn hình sẽ được phân loại lại khi đổ nội dung lại.
- Nhớ giữa các lần mở trang (mặc định bật): các bài gốc đã thấy được lưu vào `chrome.storage.local` trong 24 giờ, tối đa 500 bài. Chỉ lưu hash của nội dung (không lưu chữ gốc). Sau khi reload, bài mới trùng với bài đã nhớ sẽ bị thu gọn, còn chính bài gốc vẫn hiện. Tắt trong popup hoặc bấm **Xóa dữ liệu đã nhớ**.
- Trong mỗi nhóm bài trùng, **bản mới nhất (nằm cao nhất trong feed) luôn được hiện**; các bản cũ hơn bị thu gọn. Nếu một bài nằm cao hơn bản đang hiện (ví dụ bài mới xuất hiện sau reload) thì nó thay thế bản cũ, và bản cũ được thu gọn kèm dòng "Bài cũ trùng nội dung…; bản mới nhất đang hiện ở nhóm …". Bài đã nhớ từ lần mở trước luôn được coi là cũ hơn bài đang thấy.
- Trang chi tiết một bài (mở từ link bài, thông báo…, ví dụ `/groups/<nhóm>/posts/<id>/`) không có thứ tự bảng tin, nên bài trùng với bài đã xem luôn bị thu gọn (có nút **Hiện bài**); chính bài gốc (cùng id bài, cùng nhóm) không bao giờ bị thu gọn. Người đăng được nhận ra cùng một người dù link là `/groups/<nhóm>/user/<id>` (bảng tin nhóm) hay `/profile.php?id=<id>` (trang chi tiết).
- Nếu mở nhiều tab Facebook cùng lúc, tab ghi sau cùng sẽ ghi đè dữ liệu đã nhớ của tab trước.

## Nút Chặn nhanh ở comment

Mỗi comment của người khác có thêm nút **Chặn** cạnh "Trả lời". Bấm một lần: extension mở menu "..." của comment, bấm mục "Chặn <tên>" có sẵn của Facebook, rồi bấm "Xác nhận" trong hộp thoại của Facebook. Menu và hộp thoại được ẩn trong lúc chạy; nút báo "Đã chặn" khi xong. Việc chặn do Facebook thực hiện; extension không lưu danh sách chặn nào. Comment của chính bạn không có nút này.

- Facebook bỏ qua `element.click()` trên menu và hộp thoại, nên extension mô phỏng chuỗi sự kiện chuột đầy đủ (`core.js: realisticClick`).
- Mặc định bấm là chặn luôn. Bỏ chọn **Bấm Chặn là chặn luôn (không hỏi lại)** trong popup để luôn hỏi trước.
- Nếu menu comment không có mục "Chặn" (ví dụ quyền quản trị viên hoặc Facebook đổi menu), `background.js` mở trang cá nhân ở một tab nền (không chuyển tab); `profile-block.js` tự bấm "..." > "Chặn" > xác nhận, rồi tab tự đóng và nút ở comment báo kết quả. Chỉ tab do chính extension mở (background kiểm tra theo id tab) mới được tự chặn, nên link bên ngoài có `#dedup-block` không kích hoạt được việc chặn. Nếu thất bại, tab được đưa lên phía trước kèm thông báo để bạn chặn thủ công.
- Tắt hẳn nút bằng công tắc **Hiện nút Chặn nhanh ở mỗi comment**.

## Theo dõi bài đấu giá

Trang danh sách có thêm các phần sau (chi tiết ở các mục bên dưới):

- **Theo dõi bài (☆/★)** và **nhắc trước giờ kết thúc**: nút *Theo dõi* ở mỗi dòng. Bài đang theo dõi được nhắc bằng thông báo của Chrome khi còn **30, 10 và 2 phút** (mỗi mốc một lần, tới trễ thì chỉ nhắc mốc gần nhất), và được báo khi **có người trả giá cao hơn** lúc bắt đầu theo dõi. Chọn *Nhắc trước giờ kết thúc* = *Mọi bài còn hạn* để nhắc cả bài chưa theo dõi, hoặc *Tắt*. Bấm thông báo để mở bài. Kiểm tra chạy mỗi phút bằng `chrome.alarms` nên chỉ hoạt động khi Chrome đang mở.
- **Từ khoá theo dõi**: mỗi dòng một cụm (bài phải chứa tất cả các từ, không phân biệt hoa thường, dấu). Bài mới thấy trong 6 giờ qua khớp từ khoá được báo một lần (tối đa 5 thông báo mỗi lượt) và được đánh dấu *Khớp: …* trong danh sách.
- **Săn kèo rẻ** (app desktop, Cài đặt → Thông báo): mỗi mục gồm từ khoá, giá trần (viết kiểu `300k`, `8tr`, `1tr2`) và các tên khác của cùng món (viết tắt, viết lái, cách nhau dấu phẩy; so khớp không phân biệt hoa thường, dấu). Bài còn đấu được khớp một mục và có giá hiện tại (hoặc khởi điểm khi chưa ai trả, hoặc giá mua đứt) không quá giá trần sẽ được báo một lần, bài rẻ so với giá trần nhất báo trước (tối đa 5 thông báo mỗi lượt) và gắn nhãn *Kèo rẻ* trong danh sách. Khác từ khoá thường: không giới hạn bài mới, vì kèo rẻ còn đấu được thì vẫn đáng báo.
- **AI nhận ra tên viết tắt / viết lái** (app desktop, Cài đặt → AI, chọn Gemini hoặc vilao.ai, mặc định tắt; các tính năng AI bên dưới dùng nhà cung cấp đã chọn; *Dự phòng khi lỗi* chọn thêm một model chỉ gọi khi model chính lỗi): với các bài còn đấu được, có giá không quá giá trần nhưng chưa khớp bằng từ khoá hay tên khác, app nhờ Gemini xét xem bài có đang bán món trong mục săn kèo không (vd. "gạo ấu" cho "gạo gấu"). Cần khoá API lấy ở Google AI Studio; khoá chỉ lưu trong máy và không nằm trong file sao lưu. App chỉ gửi tên món và 400 ký tự đầu của bài (không gửi tên người bán), tối đa 8 bài mỗi yêu cầu, lượt tự chạy cách nhau ít nhất 20 giây (không giới hạn số lượt mỗi ngày); mỗi cặp (bài, món) chỉ hỏi một lần rồi nhớ kết quả (khoá `auctionAiCache`). Gặp lỗi (hết hạn mức, khoá sai, mất mạng) thì tạm nghỉ 5–60 phút rồi tự thử lại, lỗi hiện trong Cài đặt. Model mặc định `gemini-flash-lite-latest` (đổi được).
- **Quét tuỳ chọn** (bảng điều khiển của app và extension): nút **Quét** luôn chạy đầy đủ; nút **Tuỳ chọn** cạnh đó cho tick các bước (làm mới bài cũ, lấy giá chốt, bổ sung link thiếu, cuộn nhóm tìm bài mới, đọc chi tiết bài mới) và các nhóm cần quét (đang xem một nhóm thì chỉ nhóm đó được chọn sẵn). Các bước đã chọn được nhớ cho lần sau. Chọn **Đọc chi tiết bài mới** mà không chọn **Làm mới bài cũ** thì chỉ đọc bài chưa mở lần nào. Không đổi danh sách nhóm theo dõi. Không tính là một lượt quét đủ (trừ khi chọn hết mọi bước và mọi nhóm) nên không ảnh hưởng cảnh báo bộ đọc hỏng và không làm lượt quét sau bị bỏ qua.
- **Giữ an toàn tài khoản**: thấy hộp cảnh báo chặn của Facebook khi đang quét thì dừng ngay, báo thông báo và khoá quét 12 giờ (mở khoá ở Cài đặt). Mỗi giờ chỉ mở một số trang bằng tài khoản theo *Tốc độ quét* (Nhanh 90, Bình thường 60, Cẩn thận 40), kể cả quét tay; bước dư được bỏ qua và ghi vào nhật ký. Đọc ẩn danh không tính.
- **Tự nhận diện nhóm** (chỉ app desktop): lúc mở app, khi thêm nhóm và mỗi 7 ngày, app đọc trang giới thiệu của nhóm (không đăng nhập) để biết nhóm công khai hay riêng tư. Nhóm riêng tư luôn đọc bằng tài khoản. Xem ở Cài đặt > Nhóm theo dõi.
- **Đọc bài ẩn danh** (chỉ app desktop): bước mở link một bài (làm mới, lấy giá chốt, đọc bài mới, tải lại) chạy trong cửa sổ phiên trống, không dùng tài khoản. Kết quả chỉ được ghi khi đọc đủ: mở hết bình luận, thấy người đăng, người trả cao nhất có link trang cá nhân, và không ít lượt giá hơn lần trước; thiếu thì mở lại đúng bài đó bằng tài khoản (nhật ký quét ghi lý do). Nhóm bị đòi đăng nhập 2 lần liên tiếp (vd. nhóm riêng tư) dùng tài khoản trong 24 giờ; hỏng 4 bài liên tiếp thì phần còn lại của lượt quét dùng tài khoản. Quét nhóm tìm bài mới, tìm link, chặn người dùng và bình luận luôn dùng tài khoản.
- **Tải lại một bài** (app desktop và Android): nút ⟳ ở mỗi dòng (hiện khi rê chuột), nút **Tải lại giá** ở khung chi tiết hoặc *Tải lại giá bài này* trong menu chuột phải mở đúng link bài đó, đọc lại giá, hạn và bình luận rồi đóng cửa sổ quét. Bỏ qua các bộ lọc của lượt quét (vừa đọc xong, đã xong, khoá bình luận, quá số ngày) vì bạn chủ động chọn bài; cần bài đã có link, và bị từ chối khi đang có lượt quét khác. Không tính là một lượt quét đủ nên không làm lượt quét sau bị bỏ qua.
- **Chọn trình duyệt mở link** (app desktop, Cài đặt → Quét → *Mở link Facebook bằng*): danh sách là các trình duyệt cài trên máy (app trong `/Applications`, `/System/Applications`, `~/Applications` mở được link http(s) và file HTML), mặc định theo trình duyệt mặc định của macOS. Áp dụng cho nút *Mở trên Facebook*, menu chuột phải và link trong app; trình duyệt đã gỡ hoặc mở lỗi thì tự quay về trình duyệt mặc định. Android dùng hộp chọn của hệ thống nên không có mục này.
- **Tự quét nền** (mặc định tắt): *Bài theo dõi khi còn dưới 15 phút* mở lại các bài đang theo dõi mỗi 2 phút; *Thêm quét đủ mỗi giờ* quét như bấm **Quét ngay**. Cửa sổ quét tự mở không giành focus; nút **Quét bài theo dõi** quét tay riêng các bài đang theo dõi.
- **Lọc và tìm**: ô tìm (tên sản phẩm, người bán, nhóm), khoảng giá (viết như `100k`, `2tr`; tính theo giá cao nhất, chưa có thì giá khởi điểm), chọn nhóm, chỉ bài đang theo dõi. Nút **Ẩn người bán** ở mỗi dòng ẩn mọi bài của người đó; bấm tên trong mục *Người bán đã ẩn* để hiện lại.
- **Lịch sử giá**: giá cuối của các phiên đã xong (có giá và tên món) được lưu tới 1 năm, tối đa 5.000 phiên (bài nhiều suất ghi riêng từng suất), nên vẫn còn sau khi bài bị dọn khỏi danh sách. Bài đang xem có phiên tương tự (so tên món, không tính các từ chung của bài đấu giá) thì hiện *Phiên tương tự đã xong: n (lần cuối …, giữa …)*. Mục *Lịch sử giá* liệt kê 50 phiên gần nhất và cũng lọc theo ô tìm. **Xóa hết** không xoá lịch sử giá, bài theo dõi và người bán đã ẩn.
- **Lấy giá chốt**: bài đã hết hạn quá 30 phút mà lần đọc gần nhất còn trước đó được mở lại một lần để lấy giá cuối (tối đa 20 bài trong mỗi lượt quét đủ, hoặc 60 bài khi bấm *Lấy giá chốt* ở Lịch sử giá). Chỉ làm được trong 7 ngày sau hạn, trước khi bài bị dọn khỏi danh sách. Bình luận trả giá đăng sau hạn chưa được loại ra.
- **Giá theo loại hàng** (Lịch sử giá → *Theo loại hàng*): AI xếp các món giống nhau vào một loại, các loại nằm trong 8 nhóm lớn cố định (Super Sentai, Kamen Rider, Dragon Ball, One Piece, Anime & game khác, Marvel & DC, Gundam & mecha khác, Đồ khác) (nút *Gom nhóm AI*, hoặc tự chạy khi đã bật Gemini; *Gom lại từ đầu* để xếp lại toàn bộ), rồi hiện giá giữa, khoảng thường gặp (25–75%), thấp/cao, gần nhất và 30 ngày qua. Chỉ tính trên giá đã chốt nếu có. Gemini đọc bộ quy tắc phân loại (mặc định ở `auction-ai-rules.js`, sửa được trong Cài đặt → Gemini), đoạn mô tả món và ảnh đầu của bài; app ghép tên loại từ món, bộ phận, bản (Nhật/Hàn/Trung) và fake/custom. Ảnh không tải được thì xét bằng chữ. Không gửi tên người bán; dùng chung khoá với săn kèo. *Xuất CSV* để phân tích ngoài app. Bấm vào một phiên để xem ngay ở ngăn chi tiết bên phải; Facebook chỉ mở khi bấm nút trong đó. Món bị xếp sai thì bấm nút *Phân loại lại* trên dòng đó (kèm ghi chú nếu muốn): Gemini xét lại với tối đa 3 ảnh và không lặp lại loại cũ nếu thiếu căn cứ. Món đã sửa bằng ghi chú được giữ khi *Gom lại từ đầu* và làm ví dụ cho các lượt sau. Gemini tìm tên chuẩn của món; không tìm được thì loại lấy theo tên ghi trên bài. Bài **đang diễn ra** cũng được AI xếp vào đúng các loại này (sau khi lịch sử đã xếp xong, dùng lại tên loại sẵn có; lưu ở khoá `auctionLiveGroups`, chỉ nằm trong máy, không vào sao lưu hay đồng bộ): mở một loại sẽ thấy mục *Đang diễn ra* phía trên các phiên đã xong, mỗi bài kèm giá hiện tại so với giá giữa của loại (vd. "−20% so với giá giữa"). Không tính vào thống kê giá. Loại chỉ có bài đang diễn ra (chưa phiên nào xong) hiện ở cuối danh sách.
- **Tìm theo ảnh** (chỉ app macOS): ở ngăn chi tiết, Gemini so ảnh món đang xem với ảnh các phiên đã xong (tối đa 24 ảnh mỗi lượt gọi, *So thêm* để so tiếp). Tick những món đúng là cùng loại rồi gộp. App lưu ảnh thu nhỏ của các phiên đã xong vào thư mục `thumbs` trong dữ liệu app (không nằm trong sao lưu); phiên không còn link ảnh thì không so được.
- **Sao lưu / khôi phục**: tải một file JSON gồm danh sách bài, bài đã xong, bài theo dõi, lịch sử giá, người bán đã ẩn và cài đặt (nhóm, từ khoá, kèo rẻ, nhắc, quét nền). Khi khôi phục chỉ nhận đúng các khoá đã biết và đúng kiểu dữ liệu, link phải là link Facebook; mục nào không hợp lệ bị bỏ qua và được báo lại.
- **Cảnh báo bộ đọc hỏng**: sau mỗi lượt quét đủ, extension ghi số bài thấy trên trang và số bài nhận ra là bài đấu giá. Nếu lượt mới nhất thấy ≥ 10 bài mà nhận được 0 bài (trong khi thường có), hoặc số bài nhận được tụt dưới 1/4 mức thường ngày (trung vị 3 lượt trước trở lên), danh sách hiện cảnh báo đỏ và Chrome báo một lần. Khi đó mở nhóm và bấm **Chẩn đoán** trong popup.

Quét bài đấu giá trong các nhóm theo dõi (mặc định `316605308060947`, `426208205081`, `345439196133641`, `1707439593022578`, `640737300538643`) và liệt kê: hạn kết thúc (ngày, giờ), giá cao nhất hiện tại, link bài.

- Bấm **Xem bài đấu giá** trong popup để mở `auctions.html`. Danh sách hiện ngay dữ liệu đã có và tự quét lại (`auction-sweep.js`) trong một cửa sổ nhỏ, xong tự đóng; danh sách cập nhật trực tiếp trong lúc quét. Thứ tự một lượt quét:
  1. **Cập nhật bài đã có qua link**: mở thẳng link từng bài trong danh sách còn hạn (tối đa 40, hạn gần nhất trước), chuyển sang "Tất cả bình luận", bấm "Xem thêm bình luận" cho tới hết để lấy giá, mua đứt, khoá bình luận, hạn mới nhất. Link báo "nội dung không hiển thị" thì bài được đánh dấu **đã bị xoá hoặc ẩn**.
  2. **Tìm bài mới trong nhóm** (xếp theo bài mới): bỏ qua bài đã có trong danh sách, thôi cuộn khi gặp 5 bài đã có liên tiếp, 5 bài quá số ngày, 8 bài đấu giá đã kết thúc quá 1 ngày, hoặc sau 100 lần cuộn.
  3. **Đọc bài mới tìm được** qua link (bài đã mở ở bước 1 không mở lại).
- **Bài chưa đọc được hết thông tin** (thiếu hạn, giá hoặc link, hoặc có comment có số mà không hiểu là giá): mỗi lượt quét mở lại các bài này qua link (bài chưa có link thì mở trang tìm kiếm trong nhóm, tối đa 10 bài) và lưu **mẫu nội dung** (toàn văn bài, tối đa 3.000 ký tự, và tối đa 20 comment chưa đọc được) vào `chrome.storage.local` (khóa `auctionSamples`, tối đa 50 bài). Trang danh sách có mục **Bài chưa đọc được** để xem nội dung từng bài, **Copy báo cáo** để gửi bổ sung kiểu viết. Sau khi cập nhật bộ đọc, mẫu đã lưu được đọc lại tự động (khi mở danh sách và khi bắt đầu quét), chỉ điền thông tin còn thiếu; mẫu tự xóa khi bài được mở lại và đọc đủ.
- **Bài bị bỏ qua khi quét** (không nhận là bài đấu giá, hoặc quá số ngày) được lưu ở khóa `auctionSkipped` (300 bài gần nhất, 300 ký tự đầu mỗi bài) để đối chiếu xem có sót bài không; bị xoá cùng **Toàn bộ danh sách bài**.
- **Tên sản phẩm** (cột *Sản phẩm*, có trong CSV): lấy dòng có nhãn (`Tên SP:`, `Sản phẩm:`, `Item:`…), nếu không có thì lấy dòng đầu còn chữ sau khi bỏ nhãn đấu giá (`Bid`, `[ĐẤU GIÁ]`, `Phiên 12`, `Thanh lý`, hashtag) và cắt phần thông tin phiên viết liền sau (`khởi điểm`, `bước giá`, `end 22h`…); bỏ qua dòng chỉ ghi giá/hạn/luật. Bài nhiều suất không có tên chung thì nối tên các suất. Mỗi bản ghi giữ 1.500 ký tự đầu của bài nên khi bộ đọc được cập nhật, tên sản phẩm của mọi bài được tính lại khi mở danh sách / bắt đầu quét (bài lưu từ bản cũ chưa có nội dung thì đọc từ dòng đầu bài, rồi được bổ sung ở lượt mở lại qua link).
- Bản ghi trùng của cùng một bài (bản tạm chưa có id, hoặc id dạng `pfbid…`) được gộp vào bản có id số theo nhóm + đầu bài; hai id số khác nhau không bao giờ bị gộp (người bán hay dùng chung mẫu bài). Cột giá ghi lần cuối bài được kiểm tra qua link.
- Mở lại danh sách trong vòng 10 phút sau lần quét trước thì không quét lại; bấm **Quét ngay** để quét luôn, **Dừng quét** hoặc đóng cửa sổ quét để dừng. Bỏ chọn **Tự quét khi mở danh sách** để chỉ quét khi bấm. **Xóa hết** xóa danh sách bài, mẫu nội dung đã lưu, danh sách bài đã xong và mốc lượt quét trước (mở lại danh sách là quét lại từ đầu). Bài đã đọc kỹ trong 10 phút qua được bỏ qua.
- **Ghi nhớ bài đã xong** (khóa `auctionFinished`, giữ 90 ngày, tối đa 5.000 bài): bài đã có người mua đứt, bị xoá/ẩn, được đánh dấu xong bằng tay, hoặc đã qua hạn và đã từng được mở qua link thì không bao giờ được mở lại. Bài đã qua hạn mà chưa mở qua link lần nào chỉ được đọc một lần. Khi quét nhóm hay lướt bảng tin, bài đã xong được bỏ qua kể cả khi đã bị xoá khỏi danh sách sau 7 ngày, nên không bị thêm lại rồi quét lại.
- **Nhập tay**: mỗi dòng có nút **Nhập tay** (nổi bật khi bài còn thiếu thông tin; cũng có ở mục *Bài chưa đọc được*). Điền hạn kết thúc, giá cao nhất, giá khởi điểm, giá mua ngay (viết như comment: `250k`, `1tr2`), tên sản phẩm, link bài (khi chưa có link: dán link `…/posts/<id>`, bài được chuyển sang link thật), hoặc đánh dấu **Phiên đã xong** để không quét lại nữa. Thông tin nhập tay lưu trong bản ghi (trường `manual`), được phủ lên thông tin quét được và giữ qua các lần quét sau; ô để trống thì dùng thông tin quét được. Nếu quét được giá cao hơn giá nhập tay, cột giá ghi thêm "Quét thấy: …". **Bỏ nhập tay** để quay lại thông tin quét được.
- Cửa sổ quét phải hiện trên màn hình: Chrome ngừng vẽ tab nền, cửa sổ thu nhỏ hoặc bị che kín, khi đó Facebook không tải thêm bài/bình luận. Mỗi bước có giới hạn thời gian (nhóm 6 phút, bài 2 phút) nên quét không bị treo.
- Vẫn có thể quét tay: mở nhóm và cuộn, hoặc bấm **Tự cuộn** ở bảng nhỏ góc trái dưới.
- Bài được coi là bài đấu giá khi có từ như "đấu giá", "ĐG", "auc", "bước giá", "giá khởi điểm", "start", "step", "bid"… hoặc có hạn kết thúc. Extension tự bấm "Xem thêm" ở bất kỳ đâu trong bài (thử lại tối đa 3 lần nếu Facebook bỏ qua cú bấm) để đọc phần bị cắt.
- Nhận bài cả khi bảng tin nhóm không dùng `role="article"` (mỗi khối con của `role="feed"` là một bài). Id bài lấy từ link bài, link bình luận hoặc album ảnh (`set=gm.<id>`/`pcb.<id>`); link thời gian còn là `#` thì giả lập rê chuột để Facebook điền link. Bài chưa lấy được id vẫn được ghi, kèm link tìm kiếm trong nhóm, và được thay bằng link thật khi đọc được id.
- Danh sách (và file CSV) mặc định xếp theo **hạn kết thúc**: phiên đang diễn ra hết hạn sớm nhất lên đầu, rồi bài chưa đọc được hạn, cuối cùng là bài đã kết thúc / đã có người mua đứt. Chọn **Bài mới nhất** để xếp theo bài đăng mới nhất (theo id bài). Lượt quét mở nhóm theo "Bài viết mới" (tham số `sorting_setting=CHRONOLOGICAL`, và chọn ở nút sắp xếp nếu có).
- Nếu vẫn sót bài: mở nhóm, bấm **Chẩn đoán** trong popup; phần `auctions` cho biết mỗi bài có được nhận là bài đấu giá, có id, còn nút "Xem thêm" hay không.
- Hạn kết thúc đọc sau các từ "kết thúc", "chốt", "end", "KT"…: hiểu `21h30`, `21:30`, `9pm`, `9h tối`, `2/11`, `02/11/2024`, `ngày 5 tháng 11`, `thứ 7`, `CN`, `tối nay`, `mai`. Thiếu ngày hoặc giờ thì hạn được đánh dấu `≈` (ước lượng). "Tối nay", "thứ 7" được tính theo lúc extension thấy bài lần đầu.
- Giá trả lấy từ các comment ngắn chỉ có một con số: `250k`, `250`, `theo 300`, `1tr2 ạ`, `3m1` (= 3.100.000), `3m15`, `3tr100k`, `3 triệu 1 trăm`, `3 củ 1`, `3c1`, `3.1` / `3,1 triệu` (= 3,1 triệu), `3.100`, `3.100.000đ`, `5 trăm`, `5 lít 5`… Số trần dưới 10.000 hiểu là nghìn đồng, số trần có phần lẻ dưới 100 hiểu là triệu. Bỏ qua comment dài, có số điện thoại, nhiều con số, câu hỏi, `+10k` (tăng thêm), "bước giá", "ship", `1k2` (không rõ nghĩa) và giá dưới 10.000đ. Giá cao nhất = lớn nhất giữa các comment và "giá hiện tại" ghi trong bài.
- **Bài nhiều món** (mỗi dòng một suất: `S1 …`, `S2 …`, `SP1`, `Suất 1`, `Slot 1`, `Món 1`, `#1`): giá trả trong comment ghi kèm suất (`S1 20`, `s2: 30k`, `S3=1tr`, `sp1 50 ạ`, `Suất 2 120k`) được tính riêng cho từng suất; danh sách hiện giá cao nhất và số lượt của mỗi suất kèm tên món, file CSV ghi `S1 50000; S2 30000`. Comment ghi nhiều suất cùng lúc thì bỏ qua.
- **Mua đứt**: comment ngắn có "đứt" ("Đứt", "em đứt", "mua đứt"; không tính câu hỏi như "ai đứt chưa?") hoặc bài ghi "đã đứt", "đứt rồi", "đã bán" thì bài được đánh dấu **Đã có người mua đứt**, coi như đã kết thúc, giá hiện là giá mua đứt. Trong bài, "Đứt: 2tr" / "Mua ngay: 2tr" là giá mua đứt.
- **Cài đặt quét** (trong trang danh sách): chỉ quét bài đăng trong **5 ngày** gần nhất (đổi được) và **bỏ qua bài đã khoá bình luận** (mặc định bật). Ngày đăng đọc từ nhãn thời gian của bài ("3 giờ", "2 ngày", "Hôm qua lúc…", "3 tháng 11 lúc…"); không đọc được thì vẫn biết chắc bài cũ nếu extension đã thấy nó từ trước mốc, hoặc có bài id lớn hơn đã quá mốc. Bài khoá bình luận nhận ra qua dòng "đã tắt tính năng bình luận" hoặc có nút Thích mà không có nút Bình luận. Bài bị bỏ qua vẫn được giữ trong máy nhưng ẩn khỏi danh sách và không được mở khi quét; đổi cài đặt là hiện lại. Khi quét nhóm (xếp theo bài mới), gặp 5 bài quá số ngày thì thôi cuộn.
- Bảng tin chỉ hiện vài comment; lượt quét tự động mở từng bài để đọc hết bình luận. Khi tự mở một bài, extension cũng bấm "Xem thêm bình luận" (tối đa 40 lần). Giá đã thấy không bao giờ bị giảm.
- Dữ liệu chỉ lưu trong máy (`chrome.storage.local`, khóa `auctions`); bài hết hạn quá 7 ngày được xóa. Danh sách nhóm sửa được trong trang danh sách (dán id, tên hoặc link nhóm). Nếu Facebook đổi URL nhóm sang tên riêng, thêm tên đó vào danh sách.
- Phần đọc chữ nằm ở `auction-core.js` (hạn, giá, tên món) và `auction-records.js` (quản lý bản ghi: hết hạn, gộp trùng, nhập tay); phần đọc DOM ở `auction.js`. Logic của các tính năng nhắc / theo dõi / lọc / lịch sử / sao lưu là hàm thuần ở `auction-alerts.js`, `auction-filter.js`, `auction-history.js`, `auction-backup.js`; `auction-monitor.js` (service worker) nối chúng với storage và thông báo; `auctions-extras.js` là phần giao diện tương ứng.
- Khi gặp kiểu viết bài mới đọc sai, thêm mẫu vào `tests/fixtures/auction-posts.json` (kèm kết quả đúng) rồi sửa bộ đọc; `tests/auction-fixtures.test.js` sẽ báo ngay nếu một thay đổi làm đổi kết quả của các mẫu cũ. Các mẫu hiện có do tự soạn theo kiểu bài thường gặp, chưa phải bài thật.

## Kèo giá hời (bài đăng bán giá cố định)

Trang **Kèo giá hời** (thanh bên, cùng bảng điều khiển ở app và extension) gom các bài **bán giá cố định** trong những nhóm đang quét và nhờ AI đánh giá.

- **Nguồn bài**: lượt quét nhóm giữ lại bài không phải đấu giá nhưng có từ bán (`bán`, `pass`, `thanh lý`, `fix`, `để lại`…) và ghi giá; bài tìm mua hoặc ghi đã bán ở đầu bài bị bỏ. Lưu ở `saleListings` (14 ngày, tối đa theo **Cài đặt → Dữ liệu → Lưu tối đa**: 500 / 1.000 / 2.000 / 5.000, mặc định 2.000; trần này cũng áp cho danh sách bài đấu giá). Cùng người đăng rao lại cùng món (tên món trùng nhau, nội dung giống từ 85%, không kể giá) chỉ tính một bài, giữ bản đăng mới nhất.
- **AI phân tích** (cần bật AI trong Cài đặt; công tắc riêng *Phân tích bài đăng bán*, mặc định bật theo): chạy ngay khi lượt quét ghi bài mới, mỗi phút một lần gọi, tối đa 8 bài (bài khớp mục *Săn kèo rẻ* trước), trả về món gì, giá, tình trạng, đánh giá và lý do. Bài bán nhiều món được tách tối đa 15 món có ghi giá, so từng món; món hời nhất đại diện cho cả bài, ngăn chi tiết liệt kê đủ (bài đã phân tích từ trước được hỏi lại một lần). Gửi 1500 ký tự đầu của bài, ảnh đầu, tên các loại hàng trong Lịch sử giá và bộ quy tắc phân loại; **không gửi tên người bán**. Mỗi bài hỏi một lần (bản rao trùng cùng giá dùng lại kết quả), người bán đổi giá thì hỏi lại; nút **Phân tích lại** hỏi ngay một bài.
- **Thế nào là hời**: khi AI xếp được món vào một loại đã có từ 3 giá trong Lịch sử giá thì app tự so: rẻ hơn giá giữa từ 20% (hoặc không quá mức 25% thấp nhất) là **Hời**, tới mức 75% là **Giá ổn**, cao hơn là **Đắt**; đồ hỏng không được tính là hời. Không đủ dữ liệu thì dùng đánh giá của AI và ghi **AI ước lượng** (nên tự kiểm tra lại). Bài bán nhiều món có giá riêng không được chấm.
- Lịch sử giá là giá chốt **đấu giá**, thường thấp hơn giá bán cố định, nên ngưỡng "hời" khá chặt.
- Bài **Hời** mới thấy trong 24 giờ được báo một lần, rao lại rẻ hơn thì báo tiếp (tối đa 5 thông báo mỗi lượt); bấm thông báo để mở bài.
- Xoá ở Cài đặt → dọn dữ liệu → *Kèo giá hời*. Dữ liệu này nằm trong file sao lưu và được đồng bộ GitHub.

## App macOS (thư mục `desktop/`)

App Electron quét và quản lý bài đấu giá mà không cần mở Chrome. Dùng lại nguyên bộ đọc và logic nền của extension: `background.js` chạy trong tiến trình chính của app qua lớp tương thích `chrome.*` (`desktop/lib/chrome-shim.js`), còn `auction.js` được nạp vào cửa sổ quét Facebook của app như một content script. Không sửa file nào của extension.

Giao diện app viết riêng (`desktop/ui/`) theo phong cách macOS: thanh bên mờ theo hình nền (vibrancy) với các màn hình *Đang diễn ra / Sắp kết thúc / Đang theo dõi / Chưa rõ hạn / Vừa kết thúc / Đã kết thúc / Tất cả* và danh sách nhóm, danh sách bài ở giữa, ngăn chi tiết bên phải (giá, thời hạn, phiên tương tự đã xong, thao tác), cài đặt dạng nhóm bo góc như Cài đặt hệ thống, tự đổi sáng/tối và dùng màu nhấn của hệ thống. Phím tắt: ⌘F tìm, ⌘R quét/dừng, ⌘, cài đặt, ⌘1…⌘8 đổi màn hình, ↑/↓ chọn bài, Esc bỏ chọn.

**Chuyển động và thao tác kiểu macOS**
- Ngăn chi tiết **trượt ra/vào** khi chọn hoặc bỏ chọn bài (có nút ✕ và phím Esc), dòng được chọn **mờ dần** sang màu nhấn thay vì nhảy, đổi màn hình thì tiêu đề và danh sách hiện dần lần lượt, sheet trượt từ trên xuống và biến mất có chuyển động, popover và thông báo nhỏ xuất hiện mượt, đường kẻ dưới thanh công cụ chỉ hiện khi nội dung cuộn dưới nó, thanh tiến trình mảnh chạy khi đang quét. Tất cả tắt khi bật *Giảm chuyển động* trong Cài đặt hệ thống > Trợ năng.
- **Menu chuột phải** (menu native của macOS) trên dòng bài: theo dõi, đang đấu, mở Facebook, sao chép link, nhập tay, ẩn người bán.
- Danh sách và thanh bên cập nhật theo khoá, chỉ thay phần tử khi nội dung thật sự đổi (không còn mất cú bấm lúc app đang quét). Smoke test đo chuyển động thật bằng cách lấy mẫu mỗi khung hình.

**Bước giá, người trả cao nhất, bình luận nhanh**
- **Bước giá** được đọc từ bài ("Bước giá: 20k", "Bước nhảy 50.000đ", "step 100k", "bước 200k", "mỗi lần tăng tối thiểu 20k"…; "Bước 1: chuẩn bị tiền" không bị nhận nhầm). Hiện ở thẻ giá, nhập tay sửa được, và dùng để gợi ý mức trả kế tiếp. Cả extension và app đều đọc được (`stepPrice`).
- **Người trả cao nhất:** bộ đọc ghi lại chủ bình luận có số tiền lớn nhất (cùng mức thì người trả trước; bài nhiều suất thì không xác định). Thẻ *Người trả cao nhất* trong ngăn chi tiết có nút **Chặn người này…**: hỏi xác nhận, rồi app mở trang cá nhân của họ trong cửa sổ ẩn và chặn qua Facebook (dùng lại `profile-block.js` của extension). Kết quả báo lại bằng thông báo nhỏ; chặn không được thì cửa sổ hiện lên để bạn chặn thủ công.
- **Trả giá nhanh:** thẻ *Trả giá nhanh* gợi ý 3 mức kế tiếp theo bước giá (chưa biết bước giá thì tự nhập số tiền). Bấm vào một mức sẽ hiện hộp xác nhận với nội dung bình luận **sửa được** (vd. `21tr2`); bấm *Gửi bình luận* thì app mở bài trong cửa sổ ẩn, gõ chữ và nhấn Enter bằng sự kiện thật của Electron, rồi kiểm tra bình luận đã xuất hiện mới báo thành công và tự ghi bài vào *Tôi đang đấu*. **Không bao giờ tự gửi lại:** nếu không xác nhận được bình luận đã lên, app báo "chưa xác nhận, hãy kiểm tra trên Facebook" thay vì gửi lần nữa. Các lần gửi xếp hàng, cách nhau ít nhất 5 giây. Không hỗ trợ bài nhiều suất (cần ghi đúng suất).
- Hai tính năng này tác động trực tiếp lên tài khoản Facebook của bạn nên luôn hỏi xác nhận, và chỉ có trong app (extension giữ nút Chặn nhanh ở từng comment như trước).

**Độ tin cậy**
- **Phát hiện phiên Facebook hết hạn / checkpoint:** ngay khi cửa sổ quét tải xong, app kiểm tra cookie đăng nhập và địa chỉ trang (`/login`, `/checkpoint`, `/two_step_verification`…). Có vấn đề thì không bắt đầu quét, dừng lượt quét đang chạy, hiện cảnh báo đỏ ở thanh bên và trang Cài đặt, gửi một thông báo (không quá 1 lần mỗi 6 giờ). Đăng nhập lại thành công thì cảnh báo tự biến mất.
- **Sao lưu tự động:** mỗi ngày một file JSON trong `~/Library/Application Support/Dau Gia Tracker/backups/` (giữ 7 bản), cùng định dạng với nút Sao lưu nên khôi phục được bằng *Khôi phục từ file*. Trước mỗi lần khôi phục, app lưu thêm một bản `dau-gia-truoc-khoi-phuc-*.json` (giữ 3 bản).
- **Đồng bộ GitHub** (app desktop và Android, Cài đặt → Đồng bộ GitHub, mặc định tắt): giữ danh sách bài, bài sale, bài theo dõi, lịch sử giá, người bán đã ẩn, cache và cài đặt AI, dữ liệu Yahoo Auction (món đã quét, giá đã bán, phí), nhật ký thông báo, dữ liệu lọc bài trùng/chặn comment và cài đặt (kể cả repo, nhánh, đường dẫn; không gồm công tắc bật đồng bộ của máy) giống nhau giữa các máy qua một file `dau-gia-sync.json` (cùng định dạng file sao lưu) trong repo **private riêng** của bạn, không dùng repo chứa code. Cách bật: tạo repo private trống → GitHub → Settings → Developer settings → *Fine-grained tokens*, chọn đúng repo đó, quyền *Contents: Read and write* → dán `tên/repo` và token vào app trên từng máy. App tự đồng bộ khi mở và mỗi 15 phút (nút **Đồng bộ ngay** để làm ngay; nút **Chỉ lấy về** gộp dữ liệu trên GitHub vào máy mà không đẩy lên, dùng được cả khi tắt đồng bộ). Hai máy cùng sửa thì được gộp theo từng mục: thêm/xoá/đổi ở máy nào cũng áp sang máy kia (xoá bài theo dõi hay *Xoá dữ liệu quét* cũng lan sang), cùng sửa đúng một mục thì giữ bản của máy đang đồng bộ. Đang quét Yahoo thì đồng bộ hoãn tới khi quét xong. File trên GitHub không hợp lệ thì app báo lỗi và không ghi đè. Token chỉ lưu trong máy, không nằm trong file sao lưu hay file đồng bộ; không đồng bộ phiên Facebook và khoá Gemini. Lịch sử commit của repo là bản sao lưu có phiên bản.
- **Kiểm tra thông báo:** Cài đặt > Thông báo > *Gửi thử* và *Cài đặt macOS…* để bật quyền nếu không thấy thông báo.

**Tiện dùng**
- **Menu bar** hiện đếm ngược phiên sắp kết thúc gần nhất (trong 3 giờ; ưu tiên bài đang theo dõi hoặc đang đấu), **Dock** có badge số bài theo dõi/đang đấu sắp hết giờ.
- **Tôi đang đấu**: bấm *Tôi đang đấu bài này* ở chi tiết bài, nhập mức mình đã trả (và giới hạn tối đa, tuỳ chọn). App tự theo dõi bài đó, hiện *Dẫn đầu / Bị vượt giá / Vượt giới hạn* và gửi thông báo mỗi khi có mức giá mới cao hơn bạn. Có màn hình riêng *Tôi đang đấu* (⌘4).
- **Diễn biến giá**: biểu đồ bậc thang giá cao nhất theo thời gian (tối đa 80 mốc mỗi bài, bắt đầu từ lúc app thấy bài).
- **Icon riêng** (búa đấu giá) tạo bằng `npm run icon` (cần Python + Pillow).

**An toàn với tài khoản Facebook**
- **Tốc độ quét** (Cài đặt > Quét): *Nhanh* (không nghỉ, như extension), *Bình thường* (nghỉ ngẫu nhiên 2–6 giây giữa các lần mở trang, tối đa 20 lượt tự quét mỗi giờ), *Cẩn thận* (6–15 giây, 8 lượt mỗi giờ). App mặc định *Bình thường* ở lần chạy đầu; extension mặc định *Nhanh* nên không đổi hành vi cũ.
- **Giờ yên lặng**: không tự quét nền trong khoảng đã chọn (qua nửa đêm được). Nhắc giờ và thông báo vẫn hoạt động.
- Đừng chạy extension Chrome và app cùng lúc trên một tài khoản.

Chỉ phần **đấu giá** có trong app. Lọc bài trùng và nút Chặn nhanh vẫn ở extension vì chúng làm việc trên bảng tin Facebook trong Chrome.

- **Cửa sổ quét ẩn**: không giành màn hình, không bị ngừng vẽ khi bị che (khác cửa sổ của Chrome). Đã kiểm tra: cửa sổ ẩn báo `visibilityState = visible`, timer và `requestAnimationFrame` chạy bình thường. Nếu quét không ra bài, bật **Hiện cửa sổ quét** trong thanh *Ứng dụng máy tính* để xem Facebook đang hiện gì.
- **Menu bar**: mở danh sách, Quét ngay, Quét bài đang theo dõi, Dừng quét, Đăng nhập Facebook. Đóng cửa sổ chỉ ẩn đi, app vẫn chạy nền để nhắc giờ và quét. Tuỳ chọn **Mở app khi đăng nhập macOS**.
- **Thông báo** là thông báo của macOS (nhắc 30/10/2 phút, giá tăng, từ khoá khớp, kèo rẻ), chạy mỗi phút khi app đang chạy, không cần Chrome.
- **Dữ liệu** lưu ở `~/Library/Application Support/Dau Gia Tracker/data.json`, tách riêng với extension. Chuyển dữ liệu từ extension: *Tải file sao lưu* ở extension rồi *Khôi phục từ file…* ở app.
- **Đăng nhập Facebook** một lần trong app (phiên đăng nhập tách riêng với Chrome, lưu trong phân vùng `persist:facebook`). Facebook có thể yêu cầu xác minh vì đây là "thiết bị" mới; app không lưu mật khẩu.

Chạy và đóng gói (cần Node, máy Apple Silicon):

```
cd desktop
npm install
npm start              # chạy thử
npm run smoke          # kiểm tra nhanh đầu-cuối, không truy cập Facebook
npm run shots          # chụp ảnh giao diện với dữ liệu mẫu vào desktop/shots (xem bằng mắt khi chỉnh UI)
npm run package        # tạo out/BidWatch-darwin-arm64/BidWatch.app (ký ad-hoc)
```

`npm start`, `smoke` và `shots` tự chạy `npm run stage` (chép file extension dùng chung vào `desktop/ext`). Smoke và shots dùng thư mục dữ liệu tạm nên không đụng dữ liệu thật. Bản chạy từ mã nguồn (`npm start`, debug VS Code) là bản dev: dùng thư mục riêng `~/Library/Application Support/Dau Gia Tracker (Dev)/` nên chạy song song được với bản `.app`; lần đầu chạy tự chép `data.json` của bản `.app` sang. Bản dev không tự quét nền (vẫn quét tay được), bản chép đầu tiên tắt sẵn đồng bộ GitHub, cần đăng nhập Facebook riêng, và thanh menu hiện chữ `DEV`. Trong VS Code, các cấu hình có sẵn ở `.vscode/launch.json` (Run and Debug): chạy app, debug tiến trình chính, smoke test, chụp ảnh, chạy test.

### Chế độ Săn robo (Super Sentai: Yahoo Auction và các chợ Nhật, Hàn, Đài Loan, Hồng Kông)

Mục **Săn robo** ở thanh bên săn kèo robo của Gaoranger, Hurricaneger, Abaranger, Dekaranger, Boukenger.
- Món được tìm: robo hợp thể đầy đủ, hợp thể phụ (Gao Hunter, Gouraijin, Killernoh…), từng mảnh (thú máy / xe) và linh kiện tách lẻ (分売, パーツ).
- Chỉ lấy đồ chơi dòng **DX của Bandai**: tiêu đề phải có DX / デラックス / 디럭스 / 超合金, hoặc tên dòng sản phẩm của bộ DX (百獣合体, 迅雷合体, 飛翔変形, 特捜変形…). Tin không ghi những chữ này bị bỏ.
- Bản mini / lắp ráp (Minipla, SMP, HG, Action Plaedra, Robo Universe) và dòng sưu tầm người lớn (超合金魂, Super Robot Chogokin, 超造形魂) bị bỏ. Tin cũ đã lưu mà giờ bị loại sẽ được xoá ở lần quét kế tiếp.
- Tên dễ trùng (vd. 天空神 của thẻ Yu-Gi-Oh, sticker) chỉ được tính khi tiêu đề có tên series hoặc tên riêng của món đồ chơi.
- Sách, thẻ, móc khoá, cosplay và hàng nhái (祖國版, KO) bị bỏ.
- Danh mục tên robo ở `desktop/yahoo/yahoo-catalog.js`. Tên tiếng Hàn và tiếng Trung đã đối chiếu với tin đăng thật và quy về tên tiếng Nhật gốc, nên giá đã bán so được giữa các nước.

**Các chợ được quét:**

| Chợ | Nước | Cách đọc | Ghi chú |
|---|---|---|---|
| Yahoo Auction | Nhật | Trang công khai | Đấu giá; có pha đọc chi tiết món và giá đã bán (closedsearch) |
| Mercari | Nhật | Cửa sổ trình duyệt của app | Trang chặn đọc tự động nên app mở trang như người duyệt rồi đọc. Giá hiện theo tiền nơi bạn ở; app mở một trang món để lấy tỷ giá Mercari và quy về yên. Món đã bán dùng làm giá thị trường. Mua qua Buyee. |
| Off-Mall (Hard Off) | Nhật | Trang công khai | Hạng S–D quy ra tình trạng; món SOLD OUT dùng làm giá thị trường. Chỉ gửi trong Nhật nên mua qua dịch vụ mua hộ. |
| Surugaya | Nhật | — | **Tạm tắt** vì Cloudflare chặn cả trong cửa sổ trình duyệt. Bộ đọc vẫn còn (`shop-parse.js`), bật lại ở `shop-sources.js`. |
| Daangn (당근) | Hàn | Trang công khai (JSON-LD) | Phần lớn giao tay: phải hỏi người bán có gửi 택배 không |
| Ruten (露天) | Đài Loan | API tìm kiếm công khai | Lấy cả phí ship người bán ghi |
| Carousell | Hồng Kông | Trang công khai | Nhiều người chỉ giao tay (交收) |

Không làm được: **Bunjang** (robots.txt cấm đọc tự động) và **Xianyu / Taobao** (bắt đăng nhập và ký request). Nếu Mercari đòi xác minh, cửa sổ hiện lên để bạn tự làm; app không tự vượt. Chưa xác minh xong trong 3 phút thì app bỏ nguồn đó ở lượt quét này.

- **Bố cục:** danh sách bên trái, chi tiết bên phải. Chip lọc theo series, loại món (robo / mảnh lẻ / linh kiện), "Kèo ngon", "Đã kết thúc", và hàng chip theo chợ. Giá hiện theo tiền của chợ (¥, ₩, NT$, HK$). Sắp xếp: hết hạn, kèo ngon, rẻ nhất, mới. Phím ↑/↓ chọn món, Enter mở trên Yahoo, Esc đóng, ⌘F tìm.
- Mỗi món có giải thích tiếng Việt về tình trạng (mã tình trạng Yahoo + từ khoá rủi ro như ジャンク, 欠品, 動作未確認…), người bán (cửa hàng/cá nhân, % đánh giá tốt, số đánh giá, tỉnh gửi, hạn chế người đấu) và cách gửi.
**Một lượt quét** (chỉ khi bấm Quét, không quét nền) chạy Yahoo và từng chợ **song song**: mỗi chợ một làn, mỗi làn vẫn nghỉ 1,2–2 giây giữa hai trang nên không chợ nào bị dồn tải. Mercari (và Surugaya nếu bật lại) dùng chung một cửa sổ trình duyệt nên đi chung một làn.
- **Yahoo:** tìm tin đang bán bằng 24 từ khoá rút gọn (tên series + DX / 合体, và các robo không nằm sẵn trong kết quả đó; danh sách bỏ qua ở `LIVE_SKIP` trong `yahoo-catalog.js`). Trang kết quả đầy 100 món thì đọc thêm trang sau. Giá đã bán vẫn tìm đủ 45 từ khoá, mỗi từ khoá mỗi ngày một lần, mỗi lượt lấy tối đa 15 từ khoá cũ nhất.
- **Trang chi tiết Yahoo** (người bán, ship, mô tả) chỉ đọc món đáng xem, tối đa 30 món mỗi lượt, kèo ngon trước rồi món sắp hết hạn. Món đắt hơn giá thị trường quá 15% thì bỏ. Món đã đọc rồi chỉ đọc lại khi còn dưới 24 giờ.
- **Mercari:** trang "đã bán" của mỗi từ khoá chỉ đọc mỗi ngày một lần. **Daangn** dùng 10 từ khoá (một tên series + robo chính).
- Thanh trạng thái hiện tiến độ làn Yahoo và tên các chợ đang chạy cùng lúc. Một chợ lỗi không làm dừng chợ khác; Yahoo lỗi hẳn thì các chợ khác vẫn chạy xong rồi mới báo lỗi.

- **Kèo ngon theo giá thị trường:** so món đang rao với các món giống nó đã bán trên Yahoo. Món giống là cùng series, cùng loại, cùng bộ tên robo; nếu thiếu mẫu thì nới sang các món cùng robo chính. App ưu tiên mẫu cùng tình trạng (mới / đã dùng / junk) và bỏ bản ブラック, 限定, まとめ売り cùng giá lệch quá 4 lần. Cần ít nhất 3 mẫu.
  - Giá chốt thường là trung vị, kèm khoảng 25–75%.
  - Chấm theo tỉ lệ giá ÷ giá chốt thường: ≤ 0,7 là **Kèo ngon**, ≤ 0,9 là **Giá tốt**, ≤ 1,15 là ngang thị trường, cao hơn là **Đắt**.
  - Món giá cố định, hoặc đấu giá còn ≤ 24 giờ, chấm theo giá hiện tại; đấu giá còn lâu mà có "mua ngay" thì chấm theo giá mua ngay. Đấu giá còn lâu khác hiện "Còn sớm", vì giá còn lên.
  - Ngăn chi tiết có **bid tối đa nên trả** (90% giá chốt thường) kèm tổng tiền về nhà, nút "Thử giá này" và 5 món đã bán gần nhất (bấm để mở). Code ở `desktop/yahoo/yahoo-market.js`.
- **Phí về VN** (nút trên trang) theo đường mua thật: **Buyee → kho AK Express ở Nhật → AK Express bay về VN → giao tận nhà**.
  - Phần Buyee tính bằng ¥ rồi quy ra ₫: giá + ship người bán → kho Buyee (người bán chưa ghi thì ước tính) + phí dịch vụ Buyee + phí thanh toán % + ship kho Buyee → kho AK.
  - Cước AK Express theo bảng giá AK từ 22/08/2026. Bay tiết kiệm 149k/kg, bay nhanh 170k/kg (trên 20 kg: 165k/kg), tính theo cân thực, dưới 1 kg làm tròn 1 kg.
  - Hàng cồng kềnh (Dài×Rộng×Cao/6000 > cân thực) cộng (cân thể tích − cân thực) × 75k. Nội địa VN: 51k cho 1–5 kg, từ kg thứ 6 thêm 10k/kg. Phụ phí hàng hoá, gia cố chống sốc và phí gom hàng nhập tay.
  - Kiện hàng ước theo loại món; trong ngăn chi tiết nhập được cân và kích thước thật của từng món, cùng giá bid định trả. Tỷ giá và phí Buyee mặc định chỉ là ước lượng, cần kiểm tra lại.
  - **Hàn, Đài Loan, Hồng Kông** (ước lượng, sửa trong popup): giá + ship người bán → kho mua hộ + % phí mua hộ, quy ra ₫ theo tỷ giá từng nước, cộng cước về VN ₫/kg theo cân tính cước. Để so giá thị trường, giá món được quy ra yên.
  - Popup cài đặt xem trước tổng tiền ngay khi gõ. Lưu ở khoá `yahooFees`, không vào file sao lưu.
- Dữ liệu ở khoá `yahooAuctions`, `yahooScanStatus`, `yahooMarket` (giá đã bán, giữ 180 ngày). Món đã kết thúc quá 1 ngày tự bỏ.

Chép file `.app` vào `/Applications` để dùng. App chưa ký bằng Apple Developer ID nên chỉ chạy trên máy tự đóng gói; chuyển sang máy khác qua mạng sẽ bị Gatekeeper chặn. `npm run smoke` và `tests/desktop-lib.test.js` (lưu trữ, alarm, lớp tương thích, chạy `background.js` thật) là lưới an toàn khi sửa.

## App Android (thư mục `android/`)

App Android độc lập: cài thẳng lên điện thoại, không cần bật Mac. Dùng lại nguyên bộ đọc và logic nền của extension/app macOS: `background.js` chạy trong một WebView ẩn (*engine*) qua lớp `chrome.*` của `desktop/lib/chrome-shim.js`, cửa sổ quét Facebook là một WebView nạp `auction.js` như content script, giao diện là `desktop/ui/` có thêm `mobile.css` / `mobile.js` (ngăn kéo thay thanh bên, chi tiết phủ toàn màn hình, nút Back). Phần riêng của Android là lớp Kotlin: kho dữ liệu, báo thức, thông báo, dịch vụ nền, cầu nối WebView. Không có file nào của logic đọc bài bị chép hay sửa: `android/` lấy trực tiếp `desktop/ext-files.js` + `desktop/ui/` lúc build.

**Cài lên điện thoại**
- Chép file `android/app/build/outputs/apk/release/app-release.apk` sang máy (hoặc `adb install -r` khi bật USB debugging), mở file và cho phép cài từ nguồn này. Lần đầu mở app, cấp quyền thông báo.
- **Đăng nhập Facebook** một lần (Cài đặt hoặc nút ở thanh bên). Phiên đăng nhập nằm riêng trong app, không lưu mật khẩu.
- **Chuyển dữ liệu từ Mac/extension:** *Sao lưu > Tải file…* ở nơi cũ, chép file sang điện thoại, rồi *Khôi phục > Chọn file…* trong app. Trước khi khôi phục, app lưu thêm một bản dữ liệu hiện tại.
- Cài đặt > Thông báo > **Báo giờ chính xác > Cho phép…** để Android cho nhắc 30/10/2 phút đúng giờ khi màn hình tắt (không cấp thì có thể trễ vài phút).

**Khác app macOS**
- **Quét Facebook chỉ chạy khi app đang mở** trước mặt: khi app xuống nền, Android coi trang quét là ẩn và Chromium ngừng vẽ, Facebook không tải thêm bài. Đang quét thì màn hình giữ sáng. Lượt *tự quét nền* bị hoãn (không tính vào giới hạn mỗi giờ) tới lúc bạn mở app. Đã đo: trang quét báo `visibilityState = hidden`, 0 khung hình sau khi bấm Home.
- **Nhắc giờ, báo giá, từ khoá, kèo rẻ vẫn chạy nền** nhờ dịch vụ nền (một thông báo cố định "Đang theo dõi đấu giá"; tắt ở Cài đặt > *Chạy nền để nhắc giờ*). Máy khởi động lại thì mở app một lần để bật lại.
- **Trả giá nhanh** không tự gửi bình luận (Android không có cách gõ phím "thật" đủ tin cậy vào WebView): app chép nội dung bình luận (sửa được) rồi mở bài trên Facebook để bạn dán và gửi. Menu bar/Dock, mở khi đăng nhập, chọn trình duyệt mở link không có.
- **Chặn người trả cao nhất** chạy như app macOS: trang cá nhân mở trong WebView ẩn (chỉ khi app đang mở) và `profile-block.js` tự chặn. Trang này chỉ gửi được hai lệnh chặn, không đọc được dữ liệu của app. Chặn không được thì app mở trang cá nhân bằng app Facebook để bạn chặn thủ công.
- **Săn robo** có trên Android: bộ quét của app macOS (`desktop/lib/yahoo-scanner.js`) chạy trong engine, tải trang qua native (chỉ các máy chủ Yahoo, Off-Mall, Daangn, Ruten, Carousell). Mercari và Surugaya cần cửa sổ trình duyệt thật nên được bỏ qua.
- **Sao lưu tự động** mỗi ngày một file trong thư mục riêng của app (giữ 7 bản), trạng thái hiện ở Cài đặt > Dữ liệu.
- Menu chuột phải của dòng bài là **chạm giữ**. Nút Back đóng lần lượt hộp thoại, ngăn kéo, chi tiết, rồi về danh sách.
- Cửa sổ quét dùng UA Chrome máy tính (Facebook trả bản mobile cho UA WebView, DOM khác hẳn) và chỉ được ở trong `facebook.com`. Trang đó (và JS của Facebook) chỉ gọi được một cầu nối hẹp: đọc/ghi đúng các khoá `auctions`, `auctionSamples`, cài đặt quét và danh sách nhóm; không đọc được khoá Gemini hay phần dữ liệu còn lại (có test).
- Chưa kiểm chứng trên Facebook thật bằng tài khoản của bạn: bộ đọc đã chạy đúng trên trang nhóm giả (smoke test), nhưng DOM thật của Facebook có thể khác. Nếu quét ra ít bài, mở nhóm bằng app Facebook xem bài có hiện không, rồi báo lại.

**Build** (cần JDK 17, Android SDK, Node):

```
cd android
./gradlew assembleRelease   # app/build/outputs/apk/release/app-release.apk (ký bằng keystore debug, đủ để cài cho riêng bạn)
./gradlew assembleDebug     # bản debug: có Facebook giả và soi WebView bằng chrome://inspect
./gradlew testDebugUnitTest # JUnit: kho dữ liệu, bộ định tuyến, quyền cầu nối, báo thức, kiểm tra phiên
node scripts/smoke.js       # trên emulator/máy đang cắm: cài bản debug, quét nhóm giả, kiểm tra quyền của trang quét
python3 scripts/make_icons.py   # tạo lại icon từ desktop/assets/icon.png (cần Pillow)
```

Muốn ký bằng keystore riêng: đặt `DAUGIA_KEYSTORE`, `DAUGIA_KEYSTORE_PASSWORD`, `DAUGIA_KEY_ALIAS`, `DAUGIA_KEY_PASSWORD`. Bản release và bản debug ký khác nhau nên muốn đổi qua lại trên cùng một máy phải gỡ app trước.

## Test

```
node --test tests/*.test.js
```

## Lưu ý

Facebook thường đổi DOM; nếu không nhận diện được tác giả/nội dung, chỉnh các selector ở đầu `content.js`.
# fb-group-post-dedup
