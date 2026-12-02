package vn.daugia.tracker

/** Một mục của menu chọn (menu chuột phải của app macOS trở thành hộp chọn trên Android). */
data class MenuEntry(val id: String, val label: String)

/** Những việc cần Activity đang hiện (hộp thoại, chọn nơi lưu file). Null khi app không ở trước mặt người dùng. */
interface ActivityUi {
    fun showMenu(entries: List<MenuEntry>, onResult: (String?) -> Unit)

    /** Hỏi nơi lưu rồi ghi [text]; trả true nếu đã lưu, false nếu người dùng huỷ hoặc ghi lỗi. */
    fun saveFile(filename: String, text: String, onResult: (Boolean) -> Unit)
}
