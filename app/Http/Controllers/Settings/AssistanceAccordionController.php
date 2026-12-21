<?php

declare(strict_types=1);

namespace App\Http\Controllers\Settings;

use App\Http\Controllers\Controller;
use App\Http\Requests\Settings\UpdateAssistanceAccordionRequest;
use App\Models\User;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Response;

class AssistanceAccordionController extends Controller
{
    /**
     * Update the user's Assistance accordion preference.
     */
    public function update(UpdateAssistanceAccordionRequest $request): RedirectResponse|Response
    {
        /** @var User $user */
        $user = $request->user();

        $validated = $request->validated();

        $user->update([
            'assistance_collapsed_assistant_ids' => array_values($validated['collapsed_assistant_ids']),
        ]);

        // The Assistance page saves this preference in the background. Never answer with
        // back(): the edge server sends `Referrer-Policy: no-referrer`, so the previous URL
        // is unknown and Laravel would fall back to the dashboard at "/".
        if ($request->expectsJson()) {
            return response()->noContent();
        }

        return redirect()->route('assistance');
    }
}
