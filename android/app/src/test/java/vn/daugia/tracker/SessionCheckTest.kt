package vn.daugia.tracker

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SessionCheckTest {
    @Test
    fun `spots login and checkpoint pages and ignores normal ones`() {
        assertEquals(SessionProblem.LOGIN, SessionCheck.classifyUrl("https://www.facebook.com/login/?next=%2Fgroups%2F1"))
        assertEquals(SessionProblem.LOGIN, SessionCheck.classifyUrl("https://www.facebook.com/login.php"))
        assertEquals(SessionProblem.CHECKPOINT, SessionCheck.classifyUrl("https://web.facebook.com/checkpoint/1501092823525282/"))
        assertEquals(SessionProblem.CHECKPOINT, SessionCheck.classifyUrl("https://www.facebook.com/two_step_verification/authentication/"))
        assertNull(SessionCheck.classifyUrl("https://www.facebook.com/groups/316605308060947/"))
        assertNull(SessionCheck.classifyUrl("https://www.facebook.com/groups/login-tips/"))
        assertNull(SessionCheck.classifyUrl("https://example.com/login"))
        assertNull(SessionCheck.classifyUrl("not a url"))
    }

    @Test
    fun `missing login cookie means the session expired`() {
        assertEquals(SessionProblem.LOGIN, SessionCheck.problem("https://www.facebook.com/groups/1/", hasLoginCookie = false))
        assertNull(SessionCheck.problem("https://www.facebook.com/groups/1/", hasLoginCookie = true))
        assertEquals(SessionProblem.CHECKPOINT, SessionCheck.problem("https://www.facebook.com/checkpoint/1/", hasLoginCookie = true))
    }
}
