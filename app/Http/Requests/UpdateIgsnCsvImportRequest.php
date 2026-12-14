<?php

declare(strict_types=1);

namespace App\Http\Requests;

use App\Models\IgsnCsvImport;
use Illuminate\Auth\Access\Response;
use Illuminate\Foundation\Http\FormRequest;

final class UpdateIgsnCsvImportRequest extends FormRequest
{
    public function authorize(): Response
    {
        $run = $this->route('igsnCsvImport');

        return $run instanceof IgsnCsvImport && $this->user()?->id === $run->user_id
            ? Response::allow()
            : Response::denyAsNotFound();
    }

    /** @return array<string, list<string>> */
    public function rules(): array
    {
        return ['paused' => ['required', 'boolean']];
    }
}
