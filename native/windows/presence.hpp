#pragma once
#include <atomic>
#include <memory>
#include <roapi.h>
#include <UserConsentVerifierInterop.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Security.Credentials.UI.h>

namespace cap {
// Only the UI thread touches the operation, the owner HWND or the reply.
// A completion can outlive its window. It may only update its own result
// and wake dispatch. No status from a posted window message is trusted.
struct Presence {
    static constexpr UINT completed = WM_APP + 3;
    HWND owner = nullptr;
    winrt::Windows::Foundation::IAsyncInfo operation{nullptr};
    using Result = std::shared_ptr<std::atomic<int>>;
    Result result;
    std::function<void(bool)> reply;

    void finish() {
        if (!result) return;
        int status = result->load();
        if (status >= 0) resolve(status == 1);
    }

    void resolve(bool accepted) {
        auto done = std::move(reply);
        owner = nullptr;
        result.reset();
        operation = nullptr;
        done(accepted);
    }

    void cancel() {
        if (!owner) return;
        auto pending = operation;
        resolve(false);
        try { if (pending) pending.Cancel(); } catch (...) {}
    }

    template<class T>
    void watch(HWND events, const Result& state, winrt::Windows::Foundation::IAsyncOperation<T> const& task, T success) {
        // COM calls on the UI apartment may dispatch cancellation reentrantly.
        auto info = task.template as<winrt::Windows::Foundation::IAsyncInfo>();
        if (state != result) { info.Cancel(); return; }
        operation = info;
        task.Completed([events, state, success](auto const& sender, auto status) noexcept {
            bool accepted = false;
            try {
                accepted = status == winrt::Windows::Foundation::AsyncStatus::Completed && sender.GetResults() == success;
            } catch (...) {}
            state->store(accepted ? 1 : 0);
            PostMessageW(events, completed, 0, 0);
        });
    }

    void start(HWND events, HWND window, bool verify, const std::string& reason, std::function<void(bool)> done) {
#if CAP_TEST
        done(false);
#else
        using namespace winrt::Windows::Security::Credentials::UI;
        if (owner || (verify && GetForegroundWindow() != window)) return done(false);
        auto state = std::make_shared<std::atomic<int>>(-1);
        result = state;
        owner = window;
        reply = std::move(done);
        try {
            // The UWP-only RequestVerificationAsync has no HWND. Require the
            // desktop interop factory even when probing availability.
            auto factory = winrt::get_activation_factory<UserConsentVerifier, IUserConsentVerifierInterop>();
            if (state != result) return;
            if (!verify) {
                watch(events, state, UserConsentVerifier::CheckAvailabilityAsync(), UserConsentVerifierAvailability::Available);
            } else {
                winrt::hstring message{wide(reason)};
                winrt::Windows::Foundation::IAsyncOperation<UserConsentVerificationResult> task{nullptr};
                winrt::check_hresult(factory->RequestVerificationForWindowAsync(window,
                    reinterpret_cast<HSTRING>(winrt::get_abi(message)), winrt::guid_of<decltype(task)>(),
                    winrt::put_abi(task)));
                watch(events, state, task, UserConsentVerificationResult::Verified);
            }
        } catch (...) { if (state == result) cancel(); }
#endif
    }
};
}
